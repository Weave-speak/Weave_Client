// A sentence about the theme, said once and then gone.
//
// Used for the few things a person must be told without asking: a theme they were using was
// removed by the server's administrators, or a skin was refused because it hid something
// nobody may lose. Outside the shell on purpose — a skin can restyle the room, but this has
// to be readable whatever the skin did, so it is plain, in the guard's stacking layer, and
// carries its own colours.

const SHOW_MS = 9000;

export function showThemeNotice(text) {
    if (typeof document === 'undefined' || !text) return;
    document.querySelector('.theme-notice')?.remove();
    const box = document.createElement('div');
    box.className = 'theme-notice';
    box.setAttribute('role', 'status');
    const p = document.createElement('p');
    p.textContent = text;
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'OK';
    close.addEventListener('click', () => box.remove());
    box.append(p, close);
    document.body.append(box);
    setTimeout(() => box.remove(), SHOW_MS);
}
