export class TerminalScreen {
    inAltScreen = false;
    enter() {
        if (!process.stdout.isTTY)
            return;
        // Enter alternate screen buffer, hide cursor, clear screen
        process.stdout.write("\x1b[?1049h\x1b[?25l\x1b[2J\x1b[H");
        this.inAltScreen = true;
    }
    leave() {
        if (!this.inAltScreen)
            return;
        // Restore normal screen buffer, show cursor
        process.stdout.write("\x1b[?1049l\x1b[?25h");
        this.inAltScreen = false;
    }
    getDimensions() {
        return {
            width: Math.max(40, process.stdout.columns || 80),
            height: Math.max(12, process.stdout.rows || 24),
        };
    }
    /**
     * Atomic full-screen render without any terminal scrolling.
     * Uses direct cursor positioning (\x1b[row;colH) and line clearing (\x1b[2K).
     */
    writeFrame(lines) {
        if (!process.stdout.isTTY)
            return;
        const { height } = this.getDimensions();
        let frame = "\x1b[?25l"; // keep cursor hidden during buffer write
        for (let r = 0; r < height; r++) {
            const line = lines[r] || "";
            frame += `\x1b[${r + 1};1H\x1b[2K${line}`;
        }
        process.stdout.write(frame);
    }
    clear() {
        if (!process.stdout.isTTY)
            return;
        process.stdout.write("\x1b[2J\x1b[H");
    }
}
