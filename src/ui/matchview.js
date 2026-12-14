// Draws the two photos side by side and animates a line for every detail found in both.
export function drawMatch(canvas, left, right, result) {
  const gap = 18, h = Math.max(left.height, right.height);
  canvas.width = left.width + right.width + gap;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const colour = result.verdict === 'same' ? '110,231,168' : '255,138,92';
  const lines = result.lines.filter((_, i) => i % Math.max(1, Math.ceil(result.lines.length / 70)) === 0);
  let start;
  const frame = (now) => {
    start ??= now;
    const t = still ? 1 : Math.min(1, (now - start) / 1400);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(left, 0, 0);
    ctx.drawImage(right, left.width + gap, 0);
    ctx.lineWidth = Math.max(1.2, canvas.width / 900);
    lines.forEach(([x1, y1, x2, y2], i) => {
      const k = Math.max(0, Math.min(1, t * 2 - i / lines.length));
      if (!k) return;
      const tx = x2 + left.width + gap;
      ctx.strokeStyle = `rgba(${colour},0.7)`;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x1 + (tx - x1) * k, y1 + (y2 - y1) * k); ctx.stroke();
      ctx.fillStyle = `rgb(${colour})`;
      ctx.beginPath(); ctx.arc(x1, y1, 2.6, 0, 7); ctx.fill();
      if (k === 1) { ctx.beginPath(); ctx.arc(tx, y2, 2.6, 0, 7); ctx.fill(); }
    });
    if (t < 1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
