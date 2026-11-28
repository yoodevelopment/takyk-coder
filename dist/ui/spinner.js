import { glyphs, theme } from "./theme.js";
const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
export class Spinner {
    timer = null;
    currentFrame = 0;
    message = "";
    startTime = 0;
    isSpinning = false;
    constructor() { }
    start(message) {
        this.message = message;
        this.startTime = Date.now();
        this.currentFrame = 0;
        this.isSpinning = true;
        if (this.timer)
            clearInterval(this.timer);
        this.render();
        this.timer = setInterval(() => {
            this.currentFrame = (this.currentFrame + 1) % SPINNER_FRAMES.length;
            this.render();
        }, 80);
        return this;
    }
    update(message) {
        this.message = message;
        if (this.isSpinning) {
            this.render();
        }
        return this;
    }
    stop() {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        if (this.isSpinning) {
            this.clearLine();
            this.isSpinning = false;
        }
    }
    succeed(message) {
        const elapsed = this.formatElapsed();
        this.stop();
        const msg = message || this.message;
        process.stdout.write(`  ${theme.green(glyphs.check)} ${theme.text(msg)} ${theme.textDim(`(${elapsed})`)}\n`);
    }
    fail(message) {
        const elapsed = this.formatElapsed();
        this.stop();
        const msg = message || this.message;
        process.stdout.write(`  ${theme.red(glyphs.crossMark)} ${theme.text(msg)} ${theme.textDim(`(${elapsed})`)}\n`);
    }
    info(message) {
        this.stop();
        process.stdout.write(`  ${theme.cyan(glyphs.bullet)} ${theme.text(message)}\n`);
    }
    render() {
        if (!this.isSpinning)
            return;
        const frame = SPINNER_FRAMES[this.currentFrame];
        const elapsed = this.formatElapsed();
        this.clearLine();
        process.stdout.write(`  ${theme.brandBright(frame)} ${theme.text(this.message)} ${theme.textDim(`(${elapsed})`)}`);
    }
    clearLine() {
        // Clear current line from cursor to end
        process.stdout.write("\r\x1b[2K");
    }
    formatElapsed() {
        const s = ((Date.now() - this.startTime) / 1000).toFixed(1);
        return `${s}s`;
    }
}
