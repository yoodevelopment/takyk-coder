export interface ScreenDimensions {
    width: number;
    height: number;
}
export declare class TerminalScreen {
    private inAltScreen;
    enter(): void;
    leave(): void;
    getDimensions(): ScreenDimensions;
    /**
     * Atomic full-screen render without any terminal scrolling.
     * Uses direct cursor positioning (\x1b[row;colH) and line clearing (\x1b[2K).
     */
    writeFrame(lines: string[]): void;
    clear(): void;
}
