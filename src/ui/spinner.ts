import { glyphs, theme } from "./theme.js";

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export class Spinner {
  private timer: NodeJS.Timeout | null = null;
  private currentFrame = 0;
  private message = "";
  private startTime = 0;
  private isSpinning = false;

  constructor() {}

  public start(message: string): this {
    this.message = message;
    this.startTime = Date.now();
    this.currentFrame = 0;
    this.isSpinning = true;

    if (this.timer) clearInterval(this.timer);

    this.render();
    this.timer = setInterval(() => {
      this.currentFrame = (this.currentFrame + 1) % SPINNER_FRAMES.length;
      this.render();
    }, 80);

    return this;
  }

  public update(message: string): this {
    this.message = message;
    if (this.isSpinning) {
      this.render();
    }
    return this;
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.isSpinning) {
      this.clearLine();
      this.isSpinning = false;
    }
  }

  public succeed(message?: string): void {
    const elapsed = this.formatElapsed();
    this.stop();
    const msg = message || this.message;
    process.stdout.write(
      `  ${theme.green(glyphs.check)} ${theme.text(msg)} ${theme.textDim(`(${elapsed})`)}\n`
    );
  }

  public fail(message?: string): void {
    const elapsed = this.formatElapsed();
    this.stop();
    const msg = message || this.message;
    process.stdout.write(
      `  ${theme.red(glyphs.crossMark)} ${theme.text(msg)} ${theme.textDim(`(${elapsed})`)}\n`
    );
  }

  public info(message: string): void {
    this.stop();
    process.stdout.write(`  ${theme.cyan(glyphs.bullet)} ${theme.text(message)}\n`);
  }

  private render(): void {
    if (!this.isSpinning) return;
    const frame = SPINNER_FRAMES[this.currentFrame];
    const elapsed = this.formatElapsed();
    this.clearLine();
    process.stdout.write(
      `  ${theme.brandBright(frame)} ${theme.text(this.message)} ${theme.textDim(`(${elapsed})`)}`
    );
  }

  private clearLine(): void {
    // Clear current line from cursor to end
    process.stdout.write("\r\x1b[2K");
  }

  private formatElapsed(): string {
    const s = ((Date.now() - this.startTime) / 1000).toFixed(1);
    return `${s}s`;
  }
}
