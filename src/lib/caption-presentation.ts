export interface CaptionCue {
  text: string;
  original: string;
  final_: boolean;
  translating?: boolean;
}
const empty = (): CaptionCue => ({ text: "", original: "", final_: true });
/**
 * A bilingual cue is indivisible: never combine a new source with an old target.
 * For ultra-low-latency YouTube/movie captions, whenever a live partial event
 * already carries BOTH non-empty original and translation from the same turn,
 * display that live pair immediately instead of waiting 2-4s for `final_`.
 */
export class CaptionPresentation {
  private translating = false;
  private latest = empty();
  private translated = empty();
  private pair: CaptionCue | null = null;
  isTranslating() {
    return this.translating;
  }
  clear() {
    this.translating = false;
    this.latest = empty();
    this.translated = empty();
    this.pair = null;
  }
  setMode(translating: boolean) {
    if (this.translating !== translating) {
      this.clear();
      this.translating = translating;
    }
  }
  push(cue: CaptionCue) {
    if (cue.translating !== undefined) this.setMode(cue.translating);
    else if (cue.original.trim()) this.setMode(true);
    this.latest = { ...cue };
    const hasText = !!cue.text.trim();
    const hasOriginal = !!cue.original.trim();
    if (!hasText && !hasOriginal && cue.final_) {
      this.translated = empty();
      this.pair = null;
      return;
    }
    if (this.translating && hasText) this.translated = { ...cue };
    // Pair updates immediately whenever BOTH source and translation are present
    // in the same event (live or final), avoiding stale target + new source mismatch.
    if (this.translating && hasText && hasOriginal) {
      this.pair = { ...cue };
    }
  }
  restore(snapshot: {
    caption: CaptionCue;
    translating?: boolean;
    paired?: CaptionCue | null;
  }) {
    this.clear();
    const translating = snapshot.translating ?? !!snapshot.caption.original.trim();
    this.setMode(translating);
    if (snapshot.paired) this.push({ ...snapshot.paired, translating });
    this.push({ ...snapshot.caption, translating });
  }
  view(bilingual: boolean): CaptionCue {
    if (!this.translating) return { ...this.latest, original: "" };
    return { ...(bilingual ? (this.pair ?? empty()) : this.translated) };
  }
}
