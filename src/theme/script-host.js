// Where a skin's scripts run: a sealed box with a window in it.
//
// A skin may bring JavaScript for things CSS cannot do — a spectrum visualiser, a clock,
// an animated mascot. That code was written by whoever made the pack, and the pack came
// from a server, and the theme is one for the whole app: a script from one server's pack
// keeps running while you talk on another server. So a script gets nothing it could hurt
// anybody with:
//
//   - Its own <iframe sandbox="allow-scripts">, with no allow-same-origin. That is an
//     opaque origin: it cannot reach this page's DOM, its storage, its cookies, the desktop
//     bridge (window.weaveNative holds sign-in tokens), or the parent's functions.
//   - A Content-Security-Policy of default-src 'none' inside the frame. No fetch, no
//     WebSocket, no image or font from anywhere, so it cannot send what it sees to anyone.
//   - What it sees is only what is posted to it: who is speaking and how loudly (as a hue
//     and a level, never a name or a message), whether you are in voice, muted or deafened,
//     and the skin's own colours.
//
// It draws into its own frame, which the layout places in the `widget` region. Frames are
// hidden — which stops their animation frames — whenever the window is not on screen.

const FEED_HZ = 30;

// Where widgets run when the page itself forbids inline script: the browser build served by
// a Weave server, whose page policy a srcdoc frame would inherit. The server's widget page
// (/api/themes/widget-host) is sandboxed the same way and takes the script by message.
// Null everywhere else, where a srcdoc frame is used.
let hostUrl = null;
export function setWidgetHost(url) { hostUrl = url || null; }

/** The page a widget runs in. Its script is inlined, with `</script` made harmless. */
export function widgetDocument(source) {
    const safe = String(source).replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
    return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">
<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent;color:inherit}#weave-canvas{display:block;width:100%;height:100%}</style>
</head><body><canvas id="weave-canvas"></canvas><script>
(function () {
  var handlers = {};
  window.weave = {
    on: function (type, fn) { (handlers[type] = handlers[type] || []).push(fn); },
    canvas: document.getElementById('weave-canvas')
  };
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || typeof d.type !== 'string') return;
    (handlers[d.type] || []).forEach(function (fn) { try { fn(d.payload); } catch (err) {} });
  });
})();
</script><script>${safe}</script></body></html>`;
}

/**
 * Start a skin's widgets in `slot`. `source()` is called FEED_HZ times a second while the
 * window is visible and returns what to post: { voices, call }. Returns a handle to stop.
 */
export function mountWidgets(slot, widgets, scripts, { source = () => null, colours = {} } = {}) {
    if (!slot || !widgets?.length) return { stop() {}, setVisible() {} };
    const frames = [];
    for (const w of widgets) {
        const code = scripts[w.script];
        if (!code) continue;
        const frame = document.createElement('iframe');
        frame.className = 'skin-widget';
        // A frame whose colour scheme differs from the page's is painted on an opaque white
        // backdrop. The frame's document is "normal", so the frame element is too.
        frame.style.colorScheme = 'normal';
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.setAttribute('referrerpolicy', 'no-referrer');
        frame.setAttribute('aria-hidden', 'true');
        frame.setAttribute('tabindex', '-1');
        frame.setAttribute('title', 'Skin widget');
        if (hostUrl) {
            frame.src = hostUrl;
            frame.addEventListener('load', () => { post(frame, 'code', code); post(frame, 'colours', colours); });
        } else {
            frame.srcdoc = widgetDocument(code);
            frame.addEventListener('load', () => post(frame, 'colours', colours));
        }
        slot.append(frame);
        frames.push(frame);
    }

    let visible = true;
    const timer = setInterval(() => {
        if (!visible) return;
        let data = null;
        try { data = source(); } catch { /* a widget is never worth breaking the room for */ }
        if (!data) return;
        for (const f of frames) {
            post(f, 'voices', data.voices ?? []);
            post(f, 'call', data.call ?? {});
        }
    }, Math.round(1000 / FEED_HZ));

    return {
        setVisible(on) {
            visible = Boolean(on);
            for (const f of frames) f.style.display = visible ? '' : 'none';
        },
        stop() {
            clearInterval(timer);
            for (const f of frames) f.remove();
            frames.length = 0;
        },
    };
}

// '*' is correct here and only here: an opaque-origin frame has no origin to name, and what
// is posted is already the little the widget is allowed to know.
function post(frame, type, payload) {
    try { frame.contentWindow?.postMessage({ type, payload }, '*'); } catch { /* frame gone */ }
}
