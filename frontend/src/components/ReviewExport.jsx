import { useState } from 'react';
import { useToast } from '../context/ToastContext';

/** Inline the computed styles SVG text/shapes need, so the snapshot matches the screen (CSS vars/classes). */
function inlineSvgStyles(root) {
  const restore = [];
  root.querySelectorAll('svg, svg *').forEach((el) => {
    const cs = getComputedStyle(el);
    const prev = el.getAttribute('style');
    const props = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'opacity', 'font-size', 'font-weight', 'font-family', 'paint-order'];
    const style = props
      .map((p) => {
        const v = cs.getPropertyValue(p);
        return v ? `${p}:${v}` : '';
      })
      .filter(Boolean)
      .join(';');
    el.setAttribute('style', `${prev ? `${prev};` : ''}${style}`);
    restore.push([el, prev]);
  });
  return () =>
    restore.forEach(([el, prev]) => (prev == null ? el.removeAttribute('style') : el.setAttribute('style', prev)));
}

// Every block of the review, in reading order. Each is captured on its own so no card is ever split.
const BLOCKS =
  '.review-hero, .review-grid, .review-cards > .card, .review-details-title, .review-details .vx-grid > .card, .rd-foot';

// Phones (iOS especially) can't draw canvases much bigger than ~16M pixels
const MAX_AREA = 15e6;

async function captureBlocks(root) {
  const { default: html2canvas } = await import('html2canvas');
  const bg = getComputedStyle(document.body).getPropertyValue('--bg').trim() || '#020617';
  const undo = inlineSvgStyles(root);
  const scale = Math.min(2, window.devicePixelRatio || 1.5);
  const rootW = root.getBoundingClientRect().width;
  const blocks = Array.from(root.querySelectorAll(BLOCKS)).filter((el) => el.offsetHeight > 0);
  const shots = [];
  try {
    for (const el of blocks) {
      const c = await html2canvas(el, {
        backgroundColor: bg,
        scale,
        useCORS: true,
        scrollX: 0,
        scrollY: -window.scrollY,
        ignoreElements: (node) => node.matches?.('.review-hero > button') || node.dataset?.html2canvasIgnore != null,
      });
      shots.push({ canvas: c, widthFrac: Math.min(1, el.getBoundingClientRect().width / rootW) });
    }
  } finally {
    undo();
  }
  return { shots, bg, scale, rootW };
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

/**
 * Save the WHOLE review (summary + every detail card) as one tall image or a multi-page PDF.
 * Reads what's on screen only; with "Hide amounts" on, the export hides them too.
 */
export default function ReviewExport({ targetRef, year }) {
  const toast = useToast();
  const [busy, setBusy] = useState(null);

  const asImage = async () => {
    if (!targetRef.current) return;
    setBusy('image');
    try {
      const { shots, bg, scale, rootW } = await captureBlocks(targetRef.current);
      const gap = Math.round(12 * scale);
      let W = Math.round(rootW * scale);
      let H = shots.reduce((h, s2) => h + s2.canvas.height + gap, gap);
      // Shrink the final image if it would be too big for the phone to draw
      const k = Math.min(1, Math.sqrt(MAX_AREA / (W * H)), 30000 / H);
      W = Math.round(W * k);
      H = Math.round(H * k);
      const out = document.createElement('canvas');
      out.width = W;
      out.height = H;
      const ctx = out.getContext('2d');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
      let y = gap * k;
      shots.forEach(({ canvas: c }) => {
        ctx.drawImage(c, 0, y, c.width * k, c.height * k);
        y += (c.height + gap) * k;
      });
      const blob = await new Promise((res) => out.toBlob(res, 'image/png'));
      const file = new File([blob], `${year}-full-review.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: `${year} in review` });
          return;
        } catch (err) {
          if (err?.name === 'AbortError') return;
        }
      }
      download(blob, file.name);
      toast.success('Full review saved as image');
    } catch (err) {
      console.error('Review image failed', err);
      toast.error('Could not create the image');
    } finally {
      setBusy(null);
    }
  };

  const asPdf = async () => {
    if (!targetRef.current) return;
    setBusy('pdf');
    try {
      const { shots, bg } = await captureBlocks(targetRef.current);
      const { jsPDF } = await import('jspdf');
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const margin = 20;
      const usableW = pageW - margin * 2;
      const usableH = pageH - margin * 2;
      const gap = 10;
      const paint = () => {
        pdf.setFillColor(bg);
        pdf.rect(0, 0, pageW, pageH, 'F');
      };
      paint();
      let y = margin;
      shots.forEach(({ canvas: c, widthFrac }) => {
        // Narrow cards keep their proportion of the page; wide ones use the full width
        let w = usableW * (widthFrac > 0.6 ? 1 : Math.max(widthFrac, 0.5));
        let ptPerPx = w / c.width;
        let h = c.height * ptPerPx;
        // A card a bit taller than a page is shrunk to fit on one page instead of being split
        if (h > usableH && h <= usableH * 1.9) {
          ptPerPx = usableH / c.height;
          w = c.width * ptPerPx;
          h = usableH;
        }
        if (h <= usableH) {
          // Whole card on one page: start a new page if it doesn't fit
          if (y + h > pageH - margin) {
            pdf.addPage();
            paint();
            y = margin;
          }
          pdf.addImage(c.toDataURL('image/jpeg', 0.92), 'JPEG', margin + (usableW - w) / 2, y, w, h);
          y += h + gap;
        } else {
          // Taller than a page (rare): split it across pages
          let srcY = 0;
          if (y > margin) {
            pdf.addPage();
            paint();
            y = margin;
          }
          while (srcY < c.height) {
            const slicePx = Math.min(c.height - srcY, Math.floor(usableH / ptPerPx));
            const part = document.createElement('canvas');
            part.width = c.width;
            part.height = slicePx;
            part.getContext('2d').drawImage(c, 0, srcY, c.width, slicePx, 0, 0, c.width, slicePx);
            pdf.addImage(part.toDataURL('image/jpeg', 0.92), 'JPEG', margin, margin, w, slicePx * ptPerPx);
            srcY += slicePx;
            if (srcY < c.height) {
              pdf.addPage();
              paint();
            }
            y = margin + slicePx * ptPerPx + gap;
          }
        }
      });
      pdf.save(`${year}-full-review.pdf`);
      toast.success('Full review saved as PDF');
    } catch (err) {
      console.error('Review PDF failed', err);
      toast.error('Could not create the PDF');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="review-export-bar">
      <span className="muted small">Save the complete review (everything below):</span>
      <div className="review-export-actions">
        <button type="button" className="ghost-btn small" onClick={asImage} disabled={!!busy}>
          {busy === 'image' ? 'Preparing…' : 'Full review · Image'}
        </button>
        <button type="button" className="ghost-btn small" onClick={asPdf} disabled={!!busy}>
          {busy === 'pdf' ? 'Preparing…' : 'Full review · PDF'}
        </button>
      </div>
    </div>
  );
}
