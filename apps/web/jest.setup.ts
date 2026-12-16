import { deserialize, serialize } from "node:v8";

// Existing suites cover the full product (campaigns, enemies, NPCs); the beta
// gating has its own tests that override this flag.
process.env.NEXT_PUBLIC_ENABLE_PLAY_FEATURES = "1";

import "@testing-library/jest-dom";
import "fake-indexeddb/auto";

// `fake-indexeddb@6` relies on `structuredClone`, which jsdom does not expose.
if (typeof globalThis.structuredClone !== "function") {
    globalThis.structuredClone = ((value: unknown) =>
        deserialize(serialize(value))) as typeof structuredClone;
}

// DOM shims only apply to jsdom; `@jest-environment node` suites (e.g. the
// real-Supabase integration tests) have neither `window` nor `Element`.
if (typeof window !== "undefined") {
    class ResizeObserverMock {
        observe() {}
        unobserve() {}
        disconnect() {}
    }

    global.ResizeObserver = ResizeObserverMock;

    Object.defineProperty(window, "matchMedia", {
        writable: true,
        value: jest.fn().mockImplementation((query: string) => ({
            matches: query.includes("min-width"),
            media: query,
            onchange: null,
            addListener: jest.fn(),
            removeListener: jest.fn(),
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
            dispatchEvent: jest.fn(),
        })),
    });
}

if (typeof Element !== "undefined" && !Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
}
