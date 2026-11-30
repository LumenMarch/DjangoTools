// 在二维码下方合成一行（可换行）文本，用于「带文本」勾选后的预览与下载。
// 文本用 Canvas 绘制，浏览器自带中文字体，不依赖后端字体文件。

const MAX_TEXT_LINES = 4;

export interface ComposedQr {
  dataUrl: string;
  blob: Blob;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  const { promise, resolve, reject } = Promise.withResolvers<HTMLImageElement>();
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error('二维码图片加载失败'));
  image.src = src;
  return promise;
}

/** 按字符断行（中英文都按可见字符宽度换行），超过上限时末行加省略号。 */
function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  let current = '';
  for (const char of Array.from(text)) {
    const next = current + char;
    if (current && ctx.measureText(next).width > maxWidth) {
      lines.push(current);
      current = char;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  if (lines.length <= MAX_TEXT_LINES) return lines;

  const kept = lines.slice(0, MAX_TEXT_LINES);
  let last = kept[MAX_TEXT_LINES - 1];
  while (last.length > 0 && ctx.measureText(`${last}…`).width > maxWidth) {
    last = last.slice(0, -1);
  }
  kept[MAX_TEXT_LINES - 1] = `${last}…`;
  return kept;
}

/** 把二维码与文本合成为一张白底 PNG（二维码保持原尺寸在上方）。 */
export async function composeLabeledQr(
  dataUri: string,
  text: string,
  size: number,
): Promise<ComposedQr> {
  const image = await loadImage(dataUri);
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) throw new Error('当前浏览器不支持 Canvas');

  const padding = Math.max(8, Math.round(size * 0.05));
  const fontSize = Math.max(12, Math.round(size * 0.055));
  const lineHeight = Math.round(fontSize * 1.35);
  const fontFamily =
    'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
  const maxTextWidth = size - padding * 2;

  ctx.font = `${fontSize}px ${fontFamily}`;
  const lines = wrapText(ctx, text, maxTextWidth);

  const canvas = ctx.canvas;
  canvas.width = size;
  canvas.height = size + Math.round(padding * 0.4) + lines.length * lineHeight + padding;

  // 重置尺寸会清空绘图状态，字号/颜色需要重新设置
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, size, size);

  ctx.font = `${fontSize}px ${fontFamily}`;
  ctx.fillStyle = '#111111';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const textTop = size + Math.round(padding * 0.4);
  lines.forEach((line, index) => {
    ctx.fillText(line, size / 2, textTop + index * lineHeight, maxTextWidth);
  });

  const { promise: blobPromise, resolve: resolveBlob, reject: rejectBlob } =
    Promise.withResolvers<Blob>();
  canvas.toBlob(
    (result) => (result ? resolveBlob(result) : rejectBlob(new Error('二维码导出失败'))),
    'image/png',
  );
  const blob = await blobPromise;
  return { dataUrl: canvas.toDataURL('image/png'), blob };
}
