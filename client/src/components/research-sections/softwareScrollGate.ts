/** Stop expensive software-WebGL redraws during a continuous native scroll. */
export class SoftwareScrollGate {
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly cancelFrame: () => void,
    private readonly resume: () => void,
    private readonly delayMs = 160
  ) {}

  get holding() {
    return this.timer !== null;
  }

  hold() {
    this.cancelFrame();
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.resume();
    }, this.delayMs);
  }

  cancel() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
