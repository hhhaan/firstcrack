// jsdom has no ResizeObserver. Radix Switch and popper content measure themselves with it on mount.
// A file that needs real resize callbacks still stubs its own with vi.stubGlobal.
if (typeof window !== 'undefined' && !('ResizeObserver' in globalThis)) {
    globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
    };
}
