import http from "node:http";
/**
 * High-fidelity local emulator of `https://takykai.com.tm/api/v1/`
 * matching the exact production routes, headers, and SSE event formats extracted from the Next.js frontend.
 */
export declare function startMockTakykServer(port?: number): Promise<{
    server: http.Server;
    baseUrl: string;
}>;
