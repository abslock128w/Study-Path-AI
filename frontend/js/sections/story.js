// Story: four chapters whose copy swaps while the particle field morphs, plus
// HTML labels pinned onto the WebGL formations.

import { gsap, reducedMotion, formatInt, CLASSES, clamp, $, $$ } from '../core/env.js';
import { splitLines } from '../core/reveal.js';

// Where each chapter takes over, as a fraction of the story scroll.
const CHAPTER_STARTS = [0, 0.21, 0.49, 0.76];

export function initStory(stage) {
  const chapters = $$('.chapter');
  const steps = $$('.story__steps li');
  const labels = $('#storyLabels');
  const axisX = $('#axisX');
  const axisY = $('#axisY');
  const classLabels = $$('.clabel', labels);
  const counts = stage.meta.class_counts || {};

  classLabels.forEach((node, index) => {
    node.querySelector('i').textContent = `${formatInt(counts[CLASSES[index]] || 0)} students`;
  });
  if (counts.Low) $('#storyRiskCount').textContent = formatInt(counts.Low);

  // Pre-split chapter titles into masked lines for the swap animation.
  const parts = chapters.map((chapter) => {
    const split = splitLines($('.chapter__title', chapter));
    return {
      lines: split ? split.lines : [$('.chapter__title', chapter)],
      rest: [$('.chapter__no', chapter), $('.chapter__text', chapter)],
    };
  });

  let current = 0;
  function show(index, direction) {
    if (index === current) return;
    const from = parts[current];
    const to = parts[index];
    const outgoing = chapters[current];
    const incoming = chapters[index];
    current = index;

    if (reducedMotion) {
      outgoing.classList.remove('is-active');
      incoming.classList.add('is-active');
      return;
    }

    gsap.killTweensOf([...from.lines, ...from.rest, ...to.lines, ...to.rest]);
    gsap.to(from.lines, { yPercent: -112 * direction, duration: 0.55, ease: 'expo.in', stagger: 0.04 });
    gsap.to(from.rest, {
      opacity: 0,
      y: -18 * direction,
      duration: 0.4,
      ease: 'power2.in',
      onComplete: () => outgoing.classList.remove('is-active'),
    });

    incoming.classList.add('is-active');
    gsap.fromTo(to.lines, { yPercent: 112 * direction }, { yPercent: 0, duration: 1.1, ease: 'expo.out', stagger: 0.08, delay: 0.32 });
    gsap.fromTo(to.rest, { opacity: 0, y: 22 * direction }, { opacity: 1, y: 0, duration: 0.9, ease: 'expo.out', stagger: 0.08, delay: 0.5 });
  }

  // 1 when the field is exactly on `formation`, falling to 0 half a step away.
  const near = (value, formation, width = 0.42) => clamp(1 - Math.abs(value - formation) / width);

  function place(node, x, y, opacity, extra = '') {
    node.style.opacity = opacity.toFixed(3);
    if (opacity > 0.001) node.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) ${extra}`;
  }

  stage.onFrame((s) => {
    const p = s.story;
    // Which chapter owns this scroll position?
    let index = 0;
    for (let i = 0; i < CHAPTER_STARTS.length; i += 1) if (p >= CHAPTER_STARTS[i]) index = i;
    if (index !== current) show(index, index > current ? 1 : -1);

    steps.forEach((step, i) => {
      const start = CHAPTER_STARTS[i];
      const end = CHAPTER_STARTS[i + 1] ?? 1;
      step.classList.toggle('is-active', i === index);
      step.style.setProperty('--p', clamp((p - start) / (end - start)).toFixed(3));
    });

    // Labels only make sense while the story is on screen.
    const inStory = p > 0 && p < 1;
    const anchors = inStory ? s.field.getAnchors() : null;
    if (!anchors) {
      labels.style.visibility = 'hidden';
      return;
    }
    labels.style.visibility = 'visible';

    const scatter = near(s.formation, 1);
    if (anchors.scatter) {
      const { origin, xAxisEnd, yAxisEnd } = anchors.scatter;
      place(axisX, (origin.x + xAxisEnd.x) / 2 - axisX.offsetWidth / 2, origin.y + 14, scatter);
      place(axisY, origin.x - 26, (origin.y + yAxisEnd.y) / 2 + axisY.offsetWidth / 2, scatter, 'rotate(-90deg)');
    }

    const clusters = near(s.formation, 2);
    const columns = near(s.formation, 3);
    classLabels.forEach((node, i) => {
      const half = node.offsetWidth / 2;
      if (columns > clusters && anchors.columns && anchors.columns[i]) {
        const c = anchors.columns[i];
        place(node, c.x - half, c.yTop - node.offsetHeight - 14, columns);
      } else if (anchors.clusters && anchors.clusters[i]) {
        const c = anchors.clusters[i];
        place(node, c.x - half, c.y + c.r + 14, clusters);
      } else {
        node.style.opacity = '0';
      }
    });
  });
}
