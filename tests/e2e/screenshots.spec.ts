import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { addDays, todayIn, weekdayOf, zonedToUtc } from '../../shared/time';

// Picture proof for PRs: one shot of each main screen at phone and laptop width.
// Writes to $SCREENSHOT_DIR (default screenshots/) as <project>-<screen>.png. Run alone with `npm run screenshots`;
// for before/after, run it with SCREENSHOT_DIR=screenshots/before, then again with SCREENSHOT_DIR=screenshots/after.
const DEV_USER_ID = '11111111-1111-1111-1111-111111111111';
const service = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const DIR = process.env.SCREENSHOT_DIR || 'screenshots';
const TOAST_EVENT = 'Screenshot party';
// The next Monday in the dev user's timezone (or today, if it is one): CS 3500 meets then in the seed.
const today = todayIn('America/New_York');
const MONDAY = addDays(today, (8 - weekdayOf(today)) % 7);
const MATH_ID = 'c0000000-0000-0000-0000-000000000002'; // seeded MATH 2331, Mon/Wed/Thu 10:30–11:35
const CS_ID = 'c0000000-0000-0000-0000-000000000001'; // seeded CS 3500, Mon/Thu 11:45–1:25

/** The next date after today (New York) when MATH 2331 meets, and its 10:30 start. */
function nextMathMeeting(): { date: string; start: string } {
  for (let i = 1; i <= 7; i++) {
    const date = addDays(today, i);
    if ([1, 3, 4].includes(weekdayOf(date))) return { date, start: zonedToUtc(date, '10:30', 'America/New_York').toISOString() };
  }
  throw new Error('MATH 2331 never meets');
}
const QUIZ = nextMathMeeting();
// Canvas courses for the Settings shots, named the way Canvas writes them.
const SHOT_COURSES = [
  { canvas_course_id: 990001, name: 'CS3500.12345.202730 Object-Oriented Design', class_id: CS_ID },
  { canvas_course_id: 990002, name: 'MATH2331.30177.202730', class_id: MATH_ID },
  { canvas_course_id: 990003, name: 'ENGW1111FirstYearWriting.SEC04', class_id: null },
];

// More coursework for the Due soon shots: an exam tomorrow and a project later in the week.
const DUE_SHOTS = [
  { class_id: CS_ID, kind: 'exam', title: 'Screenshot exam', due_at: zonedToUtc(addDays(today, 1), '18:00', 'America/New_York').toISOString(), duration_minutes: 90 },
  { class_id: CS_ID, kind: 'project', title: 'Screenshot project', due_at: zonedToUtc(addDays(today, 4), '23:59', 'America/New_York').toISOString() },
];

// `full` shoots the whole page instead of the first screenful.
const SCREENS: [name: string, path: string, ready: (page: Page) => Promise<void>, full?: boolean][] = [
  ['month', '/?view=month', (p) => expect(p.locator('.month')).toBeVisible()],
  ['week', '/?view=week', (p) => expect(p).toHaveURL(/view=week/)],
  ['day', '/?view=day', (p) => expect(p).toHaveURL(/view=day/)],
  ['classes', '/classes', (p) => expect(p.getByRole('heading', { level: 1, name: 'Classes' })).toBeVisible()],
  // The selected semester's "…" menu, open.
  ['classes-menu', '/classes', async (p) => {
    await p.getByRole('button', { name: /options$/ }).click();
    await expect(p.locator('.menu-panel')).toBeVisible();
  }],
  ['inbox', '/review', (p) => expect(p.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible()],
  // A Canvas quiz due 11:59pm on a CS 3500 day (added for the shot, removed after): shown at the class's time.
  ['inbox-quiz', '/review', (p) => expect(p.getByText('Screenshot Canvas quiz')).toBeVisible()],
  // A class's sheet, opened from the day view.
  ['class-sheet', `/?view=day&date=${MONDAY}`, async (p) => {
    await p.getByText('CS 3500 Object-Oriented Design').first().click();
    await expect(p.getByRole('dialog')).toBeVisible();
  }],
  // The event form's color wheel, with a name typed to save it as.
  ['color-wheel', '/events/new', async (p) => {
    await p.getByRole('button', { name: 'Choose a color' }).click();
    await p.getByLabel('Name to save this color as').fill('Study');
  }],
  // The toast after a quick add whose color came from the saved "Parties" color (adds an event; removed at the end).
  ['quick-add-toast', '/', async (p) => {
    if ((p.viewportSize()?.width ?? 0) < 760) await p.locator('.fab').click();
    else await p.getByRole('button', { name: /Add anything/ }).click();
    await p.getByLabel('Quick add').fill(`${TOAST_EVENT} friday 9pm`);
    await p.getByLabel('Quick add').press('Enter');
    await p.locator('.toast').getByRole('button', { name: 'Undo' }).hover(); // holds the toast
  }],
  // The add sheet after typing "thr" and Space ("Thr", capitalized): the phone's notebook keyboard leaves the typed word as it is.
  ['quick-add-typed', '/', async (p) => {
    if ((p.viewportSize()?.width ?? 0) >= 760) {
      await p.getByRole('button', { name: /Add anything/ }).click();
      return p.getByLabel('Quick add').fill('thr ');
    }
    await p.locator('.fab').click();
    const keys = p.locator('.sketch-keys');
    for (const k of ['t', 'h', 'r']) await keys.locator(`[data-ch="${k}"]`).tap();
    await expect(keys.getByRole('button', { name: 'The', exact: true })).toBeVisible(); // the word list has loaded
    await keys.locator('[data-k="space"]').tap();
  }],
  ['settings', '/settings', (p) => expect(p.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()],
  // The "Other apps" rows, scrolled into view on a phone.
  ['settings-apps', '/settings', (p) => p.locator('#quick-add').scrollIntoViewIfNeeded()],
  // The signed-in email and Sign out, scrolled into view on a phone.
  ['settings-account', '/settings', (p) => p.getByRole('button', { name: 'Sign out' }).scrollIntoViewIfNeeded()],
  ['shortcut', '/settings/shortcut', (p) => expect(p.getByRole('heading', { level: 1, name: 'Quick add from your iPhone' })).toBeVisible(), true],
  // Right after making a key (resets the dev user's quick-add key).
  ['shortcut-key', '/settings/shortcut', async (p) => {
    await p.getByRole('button', { name: /^Make (my|a new) key$/ }).click();
    await expect(p.getByLabel('Key', { exact: true })).toBeVisible();
  }, true],
  // A new exam for MATH 2331 opened from a class meeting: the meeting's chip is picked under "In place of class".
  ['coursework-in-class', `/coursework/new?class=${MATH_ID}&date=${QUIZ.date}&time=10:30&kind=exam`, (p) => expect(p.getByRole('heading', { level: 1, name: 'New coursework' })).toBeVisible()],
  // Due soon in each of its three layouts (due-soon-variant.ts), with an exam and a project added for the shots.
  // ?due= is remembered on the device, so the default one goes last.
  ...(['days', 'countdown', 'ledger'] as const).map((v): (typeof SCREENS)[number] => [`due-soon-${v}`, `/?view=month&due=${v}`, async (p) => {
    const due = p.getByRole('region', { name: 'Due soon' });
    await expect(due.getByText('Screenshot exam')).toBeVisible();
    await due.scrollIntoViewIfNeeded();
  }]),
  // A quiz on a MATH 2331 day takes the class's place (the quiz is added for this shot and removed after).
  ['day-quiz', `/?view=day&date=${QUIZ.date}`, (p) => expect(p.getByText('Screenshot quiz').first()).toBeVisible()],
];

test.afterAll(async () => {
  await service.from('events').delete().eq('user_id', DEV_USER_ID).like('title', `${TOAST_EVENT}%`);
});

test('screenshots of the main screens', async ({ page }, info) => {
  await service.from('profiles').update({ last_canvas_sync_at: new Date().toISOString() }).eq('user_id', DEV_USER_ID);
  await service.from('coursework').delete().eq('user_id', DEV_USER_ID).eq('title', 'Screenshot quiz');
  await service.from('coursework').insert({ user_id: DEV_USER_ID, class_id: MATH_ID, kind: 'quiz', title: 'Screenshot quiz', due_at: QUIZ.start });
  await service.from('coursework').delete().eq('user_id', DEV_USER_ID).in('title', DUE_SHOTS.map((d) => d.title));
  await service.from('coursework').insert(DUE_SHOTS.map((d) => ({ ...d, user_id: DEV_USER_ID })));
  await service.from('review_items').delete().eq('user_id', DEV_USER_ID).in('external_key', ['canvas:screenshot-quiz', 'syllabus:screenshot-past-due']);
  await service.from('review_items').insert([
    {
      user_id: DEV_USER_ID, source: 'canvas', kind: 'coursework_new', class_id: CS_ID, external_key: 'canvas:screenshot-quiz', fingerprint: 'canvas:screenshot-quiz',
      payload: { title: 'Screenshot Canvas quiz', kind: 'quiz', class_id: CS_ID, due_at: zonedToUtc(MONDAY, '23:59', 'America/New_York').toISOString() },
    },
    // A syllabus assignment already past due: it waits in the Inbox set to go in done.
    {
      user_id: DEV_USER_ID, source: 'syllabus', kind: 'coursework_new', class_id: MATH_ID, external_key: 'syllabus:screenshot-past-due', fingerprint: 'syllabus:screenshot-past-due',
      payload: { title: 'Problem Set 0', kind: 'assignment', class_id: MATH_ID, due_at: zonedToUtc(addDays(today, -3), '23:59', 'America/New_York').toISOString() },
    },
  ]);
  page.on('dialog', (d) => void d.accept());
  await page.goto('/');
  await page.getByLabel('Email').fill('dev@penciled.local');
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('.month')).toBeVisible();

  for (const [name, path, ready, full] of SCREENS) {
    await test.step(name, async () => {
      await page.goto(path);
      await ready(page);
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: `${DIR}/${info.project.name}-${name}.png`, animations: 'disabled', fullPage: full, style: full ? '.tabbar { visibility: hidden; }' : undefined }); // the fixed tab bar would land mid-page
    });
  }

  // The Canvas card once a feed link is saved (a real link needs Canvas, so the status call is faked).
  await test.step('settings-canvas-connected', async () => {
    await service.from('canvas_courses').delete().eq('user_id', DEV_USER_ID).in('canvas_course_id', SHOT_COURSES.map((c) => c.canvas_course_id));
    await service.from('canvas_courses').insert(SHOT_COURSES.map((c) => ({ ...c, user_id: DEV_USER_ID })));
    await page.route('**/api/canvas-feed', (r) => r.request().method() === 'GET'
      ? r.fulfill({ json: { connected: true, usingFixtures: false, hint: 'northeastern.instructure.com/feeds/calendars/…a1b2.ics' } })
      : r.fallback());
    await page.goto('/settings');
    await expect(page.getByText('Connected', { exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: `${DIR}/${info.project.name}-settings-canvas-connected.png`, animations: 'disabled' });
    // The whole card with the course list open, with names the way Canvas writes them (long, few spaces).
    await page.locator('.course-matches summary').click();
    await page.locator('#canvas').screenshot({ path: `${DIR}/${info.project.name}-settings-canvas-courses.png`, animations: 'disabled' });
    // The saved link opened to change it (Cancel and Disconnect Canvas under the field).
    await page.getByRole('button', { name: 'Change Calendar Feed link' }).click();
    await page.locator('#canvas').screenshot({ path: `${DIR}/${info.project.name}-settings-canvas-edit.png`, animations: 'disabled' });
    await page.unroute('**/api/canvas-feed');
  });

  // No signal: the built app (the preview server; the dev server's service worker saves nothing) was opened once,
  // then it's opened again offline.
  await test.step('month offline', async () => {
    const app = `http://localhost:${(Number(process.env.E2E_PORT) || 5174) + 1}`;
    await page.goto(`${app}/?view=month`);
    await page.getByLabel('Email').fill('dev@penciled.local');
    await page.getByLabel('Password').fill('password123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.locator('.month')).toBeVisible();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); // now the service worker serves the page
    await expect(page.locator('.month')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.context().setOffline(true);
    // Without an offline copy the reload fails or the calendar never fills; the shot shows whatever is left.
    await page.reload().catch(() => {});
    await page.locator('.month').waitFor({ timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(1000);
    await page.screenshot({ path: `${DIR}/${info.project.name}-month-offline.png`, animations: 'disabled' });
    await page.context().setOffline(false);
  });
  await service.from('coursework').delete().eq('user_id', DEV_USER_ID).eq('title', 'Screenshot quiz');
  await service.from('coursework').delete().eq('user_id', DEV_USER_ID).in('title', DUE_SHOTS.map((d) => d.title));
  await service.from('review_items').delete().eq('user_id', DEV_USER_ID).in('external_key', ['canvas:screenshot-quiz', 'syllabus:screenshot-past-due']);
  await service.from('canvas_courses').delete().eq('user_id', DEV_USER_ID).in('canvas_course_id', SHOT_COURSES.map((c) => c.canvas_course_id));
});
