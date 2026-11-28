export declare class Spinner {
    private timer;
    private currentFrame;
    private message;
    private startTime;
    private isSpinning;
    constructor();
    start(message: string): this;
    update(message: string): this;
    stop(): void;
    succeed(message?: string): void;
    fail(message?: string): void;
    info(message: string): void;
    private render;
    private clearLine;
    private formatElapsed;
}
