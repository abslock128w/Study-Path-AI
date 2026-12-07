// Entry point: load what the page needs, lift the preloader, start the show.

import { gsap, ScrollTrigger, wait, formatInt, $ } from './core/env.js';
import { api } from './core/api.js';
import { initScroll } from './core/scroll.js';
import { createPreloader } from './core/preloader.js';
import { initCursor, initMagnetic } from './core/cursor.js';
import { initReveals } from './core/reveal.js';
import { initTilt } from './core/tilt.js';
import { initStage } from './core/stage.js';
import { initHero } from './sections/hero.js';
import { initStory } from './sections/story.js';
import { initPredict } from './sections/predict.js';
import { initSimulate } from './sections/simulate.js';
import { initModel } from './sections/model.js';
import { initNav, initRail, initPipeline, initMarquee, initFooter, initGrain, setApiStatus } from './sections/chrome.js';

async function boot() {
  const preloader = createPreloader();
  const scroll = initScroll();
  scroll.stop();
  window.scrollTo(0, 0);
  preloader.set(8, 'Loading typefaces');

  const fonts = (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => preloader.set(34, 'Typefaces ready'));
  const stagePromise = initStage().then((stage) => {
    preloader.set(72, `Placing ${formatInt(stage.meta.count || 0)} students`);
    return stage;
  });
  const modelPromise = api
    .model()
    .then((info) => {
      preloader.set(88, 'Reading the training report');
      return info;
    })
    .catch(() => null);

  const [stage, info] = await Promise.all([stagePromise, modelPromise, fonts, wait(1300)]);

  // ?debug exposes the stage for performance checks from the console.
  if (new URLSearchParams(window.location.search).has('debug')) window.__studypath = { stage, scroll };
  if (stage.meta.count) $('#heroCount').textContent = formatInt(stage.meta.count);
  setApiStatus(Boolean(info), info ? 'Model online' : 'API offline');

  initCursor();
  initMagnetic();
  const hero = initHero();
  initStory(stage);
  const predictor = initPredict(stage);
  initSimulate(predictor);
  initModel(info);
  initPipeline();
  initReveals();
  initTilt('.why, .plan');
  initNav(scroll);
  initRail();
  initMarquee(scroll);
  initFooter();
  initGrain();
  ScrollTrigger.refresh();

  await preloader.finish();
  clearTimeout(window.__bootTimer);
  scroll.start();
  stage.reveal();
  hero.intro();
}

boot().catch((error) => {
  // Never leave the visitor behind a preloader: show the plain page instead.
  console.error('[boot]', error);
  clearTimeout(window.__bootTimer);
  const preloader = document.getElementById('preloader');
  if (preloader) preloader.classList.add('is-done');
  document.documentElement.classList.add('is-ready');
  if (gsap) gsap.set('[data-reveal], .line__in, #nav', { clearProps: 'all' });
});
