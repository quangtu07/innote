/** Fit whole words where possible; fall back to code points for CJK and long words. */
export function fitCaptionPage(
  text: string,
  start: number,
  fits: (text: string) => boolean,
) {
  const rest = text.slice(start);
  const chars = Array.from(rest);
  let lo = 0,
    hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(chars.slice(0, mid).join(""))) lo = mid;
    else hi = mid - 1;
  }
  if (lo === chars.length) return { text: rest.trim(), end: text.length };
  let part = chars.slice(0, lo).join("");
  // Do not split a word when a usable boundary exists on this page.
  const boundaries = [...part.matchAll(/[\s,.;!?。！？、，；：]+/gu)];
  const boundary = boundaries.at(-1);
  if (boundary && boundary.index! + boundary[0].length > part.length / 2) {
    part = part.slice(0, boundary.index! + boundary[0].length);
  }
  return { text: part.trim(), end: start + part.length };
}

/**
 * Rolling tail fitter for live streaming speech: returns the latest suffix that
 * fits in the caption box immediately (0 ms artificial hold) so YouTube/movie
 * captions always keep up with the speaker's mouth.
 */
export function fitCaptionTail(
  text: string,
  fits: (text: string) => boolean,
): { text: string; start: number } {
  const trimmed = text.trim();
  if (!trimmed || fits(trimmed)) return { text: trimmed, start: 0 };
  const chars = Array.from(trimmed);
  let lo = 0,
    hi = chars.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(chars.slice(mid).join("").trimStart())) hi = mid;
    else lo = mid + 1;
  }
  let tail = chars.slice(lo).join("").trimStart();
  // Snap forward to a word boundary if the cut landed mid-word.
  if (lo > 0) {
    const m = tail.match(/^[^\s,.;!?。！？、，；：]+[\s]+(.+)$/u);
    if (m && m[1].length > tail.length * 0.45) tail = m[1];
  }
  return { text: tail, start: trimmed.length - tail.length };
}

export class CaptionPager {
  private text = "";
  private original = "";
  private final_ = true;
  private start = 0;
  private originalStart = 0;
  private end = 0;
  private originalEnd = 0;
  private shownAt = 0;
  set(text: string, original: string, now = Date.now(), final_ = true) {
    if (
      text === this.text &&
      original === this.original &&
      final_ === this.final_
    ) {
      return;
    }
    const same = (old: string, next: string, at: number) =>
      !old ||
      old.startsWith(next) ||
      next.startsWith(old) ||
      (at > 0 && old.slice(0, at) === next.slice(0, at));
    if (
      !same(this.text, text, this.start) ||
      !same(this.original, original, this.originalStart)
    ) {
      this.start = 0;
      this.originalStart = 0;
      this.shownAt = now;
    }
    if (!this.text && !this.original) this.shownAt = now;
    this.text = text;
    this.original = original;
    this.final_ = final_;
    this.start = Math.min(this.start, text.length);
    this.originalStart = Math.min(this.originalStart, original.length);
  }
  layout(
    fitText: (text: string, start: number) => { text: string; end: number },
    fitOriginal: typeof fitText,
    now = Date.now(),
    fitTextTail?: (text: string) => { text: string; start: number },
    fitOriginalTail?: (text: string) => { text: string; start: number },
  ) {
    // Live interim speech: rolling tail with zero artificial hold delay.
    if (!this.final_ && fitTextTail) {
      const t = fitTextTail(this.text);
      const o =
        this.original && fitOriginalTail
          ? fitOriginalTail(this.original)
          : { text: this.original, start: 0 };
      this.start = t.start;
      this.end = this.text.length;
      this.originalStart = o.start;
      this.originalEnd = this.original.length;
      return { text: t.text, original: o.text, delay: null };
    }
    const text = fitText(this.text, this.start),
      original = fitOriginal(this.original, this.originalStart);
    this.end = text.end;
    this.originalEnd = original.end;
    const more =
      this.end < this.text.length || this.originalEnd < this.original.length;
    // Snappier hold timing for multi-page finalized captions so fast YouTube
    // dialogue never stacks up behind the video.
    const hold = Math.min(
      1800,
      Math.max(650, Math.max(text.text.length, original.text.length) * 32),
    );
    return {
      text: text.text,
      original: original.text,
      delay: more ? Math.max(50, this.shownAt + hold - now) : null,
    };
  }
  advance(now = Date.now()) {
    if (this.end < this.text.length) this.start = this.end;
    if (this.originalEnd < this.original.length)
      this.originalStart = this.originalEnd;
    this.shownAt = now;
  }
}
