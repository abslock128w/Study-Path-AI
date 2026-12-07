// App shell for /me and /classroom: top bar (mark, sections, person, sign out), a <main> region with
// animated section switching, and an optional dim particle backdrop.
//
//   const me = await requireRole(['student']);
//   const shell = mountShell({
//     user: me,
//     nav: [{ id: 'overview', label: 'Overview', icon: 'home' }, { id: 'journeys', label: 'Journeys', icon: 'path' }],
//     onNavigate: (id) => sections[id](),          // return a Node (or a Promise of one), or call shell.show()
//     backdrop: { formation: 'nebula', intensity: 0.22 },
//   });
//
// Sections live in the URL hash (#journeys), so Back/Forward and reloads work. On phones the section
// links become a bottom bar. After a user-initiated switch, focus moves to the new section's first
// heading so keyboard and screen reader users land in the right place.

import { el, gsap } from '../core/env.js';
import { logout } from '../core/session.js';
import { icon } from './icons.js';
import { avatar, tag } from './data.js';
import { ROLE_LABEL } from './format.js';
import { motionOK, EASE, swap, leave, endBoot } from './motion.js';
import { mountBackdrop } from './backdrop.js';
import { toast } from './overlays.js';

export function mountShell({ user, nav = [], onNavigate, backdrop, root = document.body, home } = {}) {
  const name = (user && (user.display_name || user.username)) || 'Signed in';
  const role = (user && ROLE_LABEL[user.role]) || 'Signed in';
  const homeHref = home || (user && user.home) || '/';

  // ----- backdrop
  let field = null;
  if (backdrop) {
    const canvas = el('canvas', { class: 'app-backdrop', 'aria-hidden': 'true' });
    root.prepend(canvas, el('div', { class: 'app-veil app-veil--shell', 'aria-hidden': 'true' }));
    field = mountBackdrop(canvas, { formation: 'nebula', intensity: 0.22, ...backdrop });
  }

  // ----- bar
  const links = nav.map((item) => el('a', { class: 'shell__link', href: `#${item.id}`, data: { id: item.id } }, [
    icon(item.icon || 'spark'),
    el('span', { class: 'shell__link-text', text: item.label }),
    el('span', { class: 'shell__badge mono', hidden: '' }),
  ]));
  const navNode = el('nav', { class: 'shell__nav', 'aria-label': 'Sections' }, el('ul', {}, links.map((link) => el('li', {}, link))));
  const signOut = el('button', { type: 'button', class: 'shell__signout', 'aria-label': 'Sign out' }, [icon('logout'), el('span', { class: 'shell__signout-text', text: 'Sign out' })]);
  const header = el('header', { class: 'shell__bar' }, [
    el('a', { class: 'shell__brand', href: homeHref, 'aria-label': 'StudyPath AI, home' }, [
      el('span', { class: 'mark', 'aria-hidden': 'true' }, [el('i'), el('i'), el('i'), el('i')]),
      el('span', { class: 'shell__word' }, ['StudyPath', el('em', { text: 'AI' })]),
    ]),
    nav.length ? navNode : el('span'),
    el('div', { class: 'shell__me' }, [
      avatar(name, { size: 34 }),
      el('div', { class: 'shell__who' }, [el('span', { class: 'shell__name', text: name }), tag(role, { tone: 'accent' })]),
      signOut,
    ]),
  ]);
  const main = el('main', { class: 'shell__main', id: 'app-main', tabindex: '-1' });
  const skip = el('a', { class: 'skip-link', href: '#app-main' }, 'Skip to content');
  root.classList.add('has-shell');
  if (nav.length) root.classList.add('has-shell-nav');
  root.append(skip, header, main);

  // ----- sign out
  signOut.addEventListener('click', async () => {
    signOut.disabled = true;
    signOut.classList.add('is-working');
    try {
      await logout();
    } catch (error) {
      // The session may already be gone; the login page will tell.
      console.warn('[shell] sign-out request failed:', error);
    }
    if (field) field.setIntensity(0);
    await leave('/login', { replace: true });
  });

  // ----- sections
  let current = null;
  let first = true;

  function setActive(id) {
    for (const link of links) {
      if (link.dataset.id === id) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  }

  /** Put a node into <main> with the animated hand-over. focus: move focus to its first heading. */
  async function show(node, { focus = !first } = {}) {
    const done = await swap(main, node);
    if (!done) return;
    if (focus) {
      const heading = main.querySelector('h1, h2');
      const target = heading || main;
      if (heading && !heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    }
  }

  async function navigate(id, { initial = false } = {}) {
    const known = nav.find((item) => item.id === id) ? id : nav[0] && nav[0].id;
    if (!known || known === current) return;
    current = known;
    setActive(known);
    if (!initial) window.scrollTo({ top: 0, behavior: motionOK ? 'smooth' : 'auto' });
    if (!onNavigate) return;
    try {
      const result = await onNavigate(known, { main, initial });
      if (result && result.nodeType && current === known) await show(result, { focus: !initial });
    } catch (error) {
      console.error('[shell] section failed:', error);
      toast('This section did not load. Try again.', { kind: 'error' });
    }
    first = false;
  }

  window.addEventListener('hashchange', () => navigate(window.location.hash.slice(1)));

  // ----- entrance
  window.__appReady = true; // forms may submit from now on (see preboot.js)
  endBoot();
  if (motionOK) {
    gsap.fromTo(header, { opacity: 0, y: -16 }, { opacity: 1, y: 0, duration: 0.9, ease: EASE.out, clearProps: 'transform,opacity' });
    gsap.fromTo(links, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.8, ease: EASE.out, stagger: 0.05, delay: 0.15, clearProps: 'transform,opacity' });
  }
  navigate(window.location.hash.slice(1), { initial: true });

  return {
    header,
    main,
    backdrop: field,
    show,
    navigate: (id) => {
      if (window.location.hash.slice(1) !== id) window.location.hash = id;
      else navigate(id);
    },
    setActive,
    get current() {
      return current;
    },
    /** A small count next to a section link: setBadge('assignments', 3); setBadge('assignments', 0) hides it. */
    setBadge(id, count) {
      const link = links.find((l) => l.dataset.id === id);
      if (!link) return;
      const badge = link.querySelector('.shell__badge');
      badge.hidden = !count;
      badge.textContent = count ? String(count) : '';
      const label = link.querySelector('.shell__link-text').textContent;
      if (count) link.setAttribute('aria-label', `${label}, ${count} new`);
      else link.removeAttribute('aria-label');
    },
  };
}
