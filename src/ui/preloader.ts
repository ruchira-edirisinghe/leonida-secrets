/**
 * The intro screen (markup and critical CSS are inline in index.html, so it shows before the app's code has loaded).
 * Its bar follows real work: every tracked promise (data files, map tiles, fonts, images, shader warm-up) moves it on
 * by its weight. The bar eases towards that number, so it never jumps or goes backwards.
 */
const TIPS = [
  "Press / anywhere to search places, secrets and collectibles.",
  "Hide unnamed in the Map tab clears thousands of anonymous buildings off the map.",
  "Switch to Night at the bottom right to see Leonida after dark.",
  "Press F on a pin card to mark it found. Your progress stays in this browser.",
  "Drag the compass to turn the map; click it to face north again.",
  "The coloured dot on a secret says how sure we are it's real.",
  "Copy a pin's link with C and send it to a friend.",
];
/** The intro stays at least this long, so it never just flashes. */
const MIN_MS = 2600;

export class Preloader {
  private root = document.getElementById("loading");
  private fill = document.getElementById("intro-fill");
  private pct = document.getElementById("intro-pct");
  private stepEl = document.getElementById("intro-step");
  private tipEl = document.getElementById("intro-tip");
  private total = 0;
  private done = 0;
  private shown = 0;
  private t0 = performance.now();
  private raf = 0;
  private tipTimer = 0;
  private finished = false;

  constructor() {
    if (!this.root) return;
    // The bar already crept forward while the page's code downloaded (a CSS animation); continue from there.
    const crept = this.fill?.getBoundingClientRect().width ?? 0;
    const full = this.fill?.parentElement?.getBoundingClientRect().width ?? 1;
    this.shown = Math.min(0.12, crept / full);
    this.fill?.classList.add("live");
    let tip = Math.floor(Math.random() * TIPS.length);
    const showTip = () => {
      if (!this.tipEl) return;
      this.tipEl.classList.remove("in");
      void this.tipEl.offsetWidth;
      this.tipEl.textContent = TIPS[tip++ % TIPS.length];
      this.tipEl.classList.add("in");
    };
    showTip();
    this.tipTimer = window.setInterval(showTip, 3200);
    const tick = () => {
      const target = this.total ? 0.12 + 0.88 * (this.done / this.total) : 0.12;
      this.shown += (target - this.shown) * 0.12;
      if (target - this.shown < 0.002) this.shown = target;
      this.paint();
      this.raf = requestAnimationFrame(tick);
    };
    tick();
  }

  private paint() {
    if (this.fill) this.fill.style.transform = `scaleX(${this.shown.toFixed(4)})`;
    if (this.pct) this.pct.textContent = `${Math.round(this.shown * 100)}%`;
  }

  /** Counts a piece of loading work towards the bar. `label` shows while it runs. */
  track<T>(work: Promise<T>, label: string, weight = 1): Promise<T> {
    this.total += weight;
    this.step(label);
    const settle = () => { this.done += weight; };
    work.then(settle, settle);
    return work;
  }

  step(label: string) {
    if (this.stepEl && !this.finished) this.stepEl.textContent = label;
  }

  /** Waits for the bar to fill, then plays the exit and removes the screen. Resolves as the map is revealed. */
  async finish(): Promise<void> {
    if (!this.root) return;
    this.finished = true;
    this.total ||= 1;
    this.done = this.total;
    const wait = Math.max(0, MIN_MS - (performance.now() - this.t0));
    await new Promise((r) => setTimeout(r, wait));
    await new Promise<void>((r) => {
      const check = () => {
        if (this.shown >= 0.97 && this.stepEl) this.stepEl.textContent = "Welcome to Leonida";
        this.shown >= 0.999 ? r() : requestAnimationFrame(check);
      };
      check();
    });
    await new Promise((r) => setTimeout(r, 220));
    cancelAnimationFrame(this.raf);
    clearInterval(this.tipTimer);
    const root = this.root;
    root.classList.add("done");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    setTimeout(() => root.remove(), reduced ? 0 : 1100);
  }

  fail(message: string) {
    cancelAnimationFrame(this.raf);
    clearInterval(this.tipTimer);
    if (!this.root) return;
    this.root.classList.add("failed");
    const p = this.root.querySelector<HTMLElement>(".intro-error");
    if (p) { p.textContent = message; p.hidden = false; }
  }
}

/** A promise for an image (resolves either way: a missing optional image must not stop the intro). */
export function imageReady(src: string): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = img.onerror = () => resolve();
    img.src = src;
  });
}
