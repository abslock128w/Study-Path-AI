// Shared helpers and environment flags used by every module.

export const gsap = window.gsap;
export const ScrollTrigger = window.ScrollTrigger;
export const SplitText = window.SplitText;

export const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

export const CLASSES = ['Low', 'Average', 'Good', 'Excellent'];

export const RISK_LABEL = {
  Low: 'High risk',
  Average: 'Needs improvement',
  Good: 'On track',
  Excellent: 'Low risk',
};

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

/** Read a design token so JS and CSS never disagree about a colour. */
export function token(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/**
 * Build a DOM node without innerHTML. Everything that comes from the server
 * goes through textContent, so a hostile string can never become markup.
 */
export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'data') Object.assign(node.dataset, value);
    else if (key === 'vars') for (const [k, v] of Object.entries(value)) node.style.setProperty(k, v);
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

export const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const formatInt = (value) => new Intl.NumberFormat('en-IN').format(Math.round(value));

/** "num__previous_marks" -> "Previous marks" */
export function prettyFeature(name) {
  const clean = String(name)
    .replace(/^(num|cat|remainder)__/, '')
    .replace(/_/g, ' ')
    .trim();
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/** Tween a number inside an element (used for every counter on the page). */
export function countTo(node, value, { duration = 1.6, decimals = 0, format } = {}) {
  const render = (v) => {
    node.textContent = format ? format(v) : v.toFixed(decimals);
  };
  if (reducedMotion || !gsap) {
    render(value);
    return null;
  }
  const state = { v: parseFloat(node.dataset.value || '0') || 0 };
  node.dataset.value = String(value);
  return gsap.to(state, {
    v: value,
    duration,
    ease: 'expo.out',
    onUpdate: () => render(state.v),
  });
}
