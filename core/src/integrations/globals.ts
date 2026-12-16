import { isBrowser, isNode } from '../env';
import { safe } from '../utils';

/**
 * Global error handlers.
 *
 * Browser: window.onerror, unhandledrejection and failed file loads. Node: uncaughtException and
 * unhandledRejection.
 *
 * The Node side deliberately does NOT swallow a fatal error. Keeping a process
 * alive after an uncaught exception leaves it in an undefined state; the SDK's
 * job is to report and then let the default behaviour happen. This is the same
 * lesson the PHP SDK carries: telemetry must never change how the host app
 * behaves.
 */

export interface GlobalHooks {
    capture: (error: unknown, extra: { handled: boolean; type?: string }) => void;
    /**
     * A file the page asked for did not load. `breaksPage` is true for scripts
     * and stylesheets; a missing picture is context, not an error.
     */
    resource: (failure: FailedResource) => void;
    /** Give the transport a moment to flush before the process dies. */
    flush: () => Promise<void>;
}

export interface FailedResource {
    tag: string;
    /** Without query string and credentials. */
    url: string;
    breaksPage: boolean;
}

/** Distinct failed URLs remembered per page, so a retry loop is reported once. */
const MAX_RESOURCES = 200;

/**
 * The element behind a failed load, or null for a real script error.
 *
 * Load failures do not bubble, but the capture phase sees them: the same
 * `error` event name, with an element as target and NO message. Treated as a
 * script error they all became one event reading `{"name":"Error"}`.
 */
function failedResource(event: Event): FailedResource | null {
    const el = event.target as any;
    if (!el || el === window || typeof el.tagName !== 'string') return null;
    // ErrorEvent always has a message, whatever it was dispatched on.
    if (typeof (event as ErrorEvent).message === 'string' || (event as ErrorEvent).error) return null;

    const tag = el.tagName.toLowerCase();
    // SVG elements carry an SVGAnimatedString in href, not a string.
    const raw = [el.currentSrc, el.src, el.href, el.href && el.href.baseVal, el.data].find(
        (v) => typeof v === 'string' && v !== '',
    );
    const url = raw
        ? /^(data|blob):/i.test(raw)
            ? raw.slice(0, raw.indexOf(':') + 1)
            : raw
                  .replace(/[?#].*$/, '')
                  .replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1')
                  .slice(0, 300)
        : '';
    const breaksPage =
        tag === 'script' || (tag === 'link' && /\bstylesheet\b/i.test(String(el.rel || '')));

    return { tag, url, breaksPage };
}

export function installGlobalHandlers(hooks: GlobalHooks): () => void {
    const undo: Array<() => void> = [];

    if (isBrowser) {
        const reported = new Set<string>();
        const onError = (event: ErrorEvent) => {
            safe(() => {
                const failed = failedResource(event);
                if (failed) {
                    const key = failed.tag + ' ' + failed.url;
                    if (reported.has(key) || reported.size >= MAX_RESOURCES) return;
                    reported.add(key);
                    hooks.resource(failed);
                    return;
                }
                // event.error carries the real stack; message-only events (e.g.
                // cross-origin "Script error.") still produce a usable record.
                const err =
                    event.error ||
                    ({
                        name: 'Error',
                        message: event.message,
                        stack: undefined,
                    } as any);
                hooks.capture(err, { handled: false, type: 'onerror' });
            });
        };

        const onRejection = (event: PromiseRejectionEvent) => {
            safe(() => {
                const reason = (event as any).reason;
                hooks.capture(reason, { handled: false, type: 'unhandledrejection' });
            });
        };

        safe(() => window.addEventListener('error', onError, true));
        safe(() => window.addEventListener('unhandledrejection', onRejection as any, true));

        undo.push(() => {
            safe(() => window.removeEventListener('error', onError, true));
            safe(() => window.removeEventListener('unhandledrejection', onRejection as any, true));
        });
    }

    if (isNode) {
        const onUncaught = (err: unknown) => {
            hooks.capture(err, { handled: false, type: 'uncaughtException' });
            // Flush, then re-raise the default behaviour. If another listener is
            // registered, Node will not exit on its own — that is the host's
            // choice and we must not override it.
            safe(() => {
                void hooks.flush().then(() => {
                    if (process.listenerCount('uncaughtException') <= 1) {
                        process.exit(1);
                    }
                });
            });
        };

        const onUnhandled = (reason: unknown) => {
            hooks.capture(reason, { handled: false, type: 'unhandledRejection' });
        };

        safe(() => process.on('uncaughtException', onUncaught));
        safe(() => process.on('unhandledRejection', onUnhandled));
        // Best-effort flush of anything still queued at normal shutdown.
        safe(() => process.on('beforeExit', () => void hooks.flush()));

        undo.push(() => {
            safe(() => process.off('uncaughtException', onUncaught));
            safe(() => process.off('unhandledRejection', onUnhandled));
        });
    }

    return () => {
        for (const fn of undo) safe(fn);
    };
}
