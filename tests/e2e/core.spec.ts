import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { addDays, todayIn, weekdayOf, zonedToUtc } from '../../shared/time';
import { makePdf } from '../fixtures/make-pdf';

// Core flows at phone (390px) and laptop (1280px) widths. Runs as the seeded dev user; every test cleans up after itself.
const DEV_USER_ID = '11111111-1111-1111-1111-111111111111';
const service = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const TITLE = 'E2E study session';

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('Email').fill('dev@penciled.local');
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('.month')).toBeVisible();
}

const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 760;

async function openAddSheet(page: Page) {
  if (phone(page)) await page.locator('.fab').click();
  else await page.getByRole('button', { name: /Add anything/ }).click();
  await expect(page.getByLabel('Quick add')).toBeFocused();
}

test.beforeEach(async () => {
  // No auto Canvas sync on open, and nothing left over from an earlier failed run.
  await service.from('profiles').update({ last_canvas_sync_at: new Date().toISOString() }).eq('user_id', DEV_USER_ID);
  await service.from('events').delete().eq('user_id', DEV_USER_ID).like('title', `${TITLE}%`);
});

test('sign in and move around the calendar', async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(page).toHaveURL(/view=week/);
  await page.getByRole('button', { name: 'Day', exact: true }).click();
  await expect(page).toHaveURL(/view=day/);

  await page.getByRole('button', { name: 'Next' }).click();
  const today = page.getByRole('button', { name: 'Today', exact: true });
  await expect(today).toBeVisible();
  await today.click();
  await expect(today).toBeHidden();

  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(page.locator('.month')).toBeVisible();

  // Every destination opens.
  for (const [name, heading] of [['Classes', 'Classes'], [/^Inbox/, 'Inbox'], ['Settings', 'Settings']] as const) {
    await page.getByRole('link', { name }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  }
  await page.getByRole('link', { name: 'Calendar' }).first().click();
  await expect(page.locator('.month')).toBeVisible();
});

test('a tab seen before draws at once from the cache, with no loading squiggle', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Classes' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Classes' })).toBeVisible();
  await expect(page.locator('.notebook').first()).toBeVisible();

  // From here on, note any loading state: the squiggle (in the page at once, though CSS shows it after 300ms) or
  // the calendar's sketched-in empty grid.
  await page.evaluate(() => {
    const w = window as unknown as { loadingSeen: string[] };
    w.loadingSeen = [];
    const look = () => document.querySelector('.squiggle, .page.sketching') && w.loadingSeen.push(location.pathname);
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  });
  await page.getByRole('link', { name: 'Calendar' }).first().click();
  await expect(page.locator('.month')).toBeVisible();
  await page.getByRole('link', { name: 'Classes' }).first().click();
  await expect(page.locator('.notebook').first()).toBeVisible();
  await page.getByRole('link', { name: 'Calendar' }).first().click();
  await expect(page.locator('.month')).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(await page.evaluate(() => (window as unknown as { loadingSeen: string[] }).loadingSeen)).toEqual([]);
});

test('add, edit, complete and delete an item', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await signIn(page);

  await test.step('add with a sentence', async () => {
    await openAddSheet(page);
    await page.getByLabel('Quick add').fill(`${TITLE} tomorrow 3pm`);
    await page.getByLabel('Quick add').press('Enter');
    await expect(page.locator('.toast')).toContainText(`Added ${TITLE}`);
  });

  await test.step('open it from the toast and edit it', async () => {
    await page.locator('.toast').getByRole('button', { name: new RegExp(`Added ${TITLE}`) }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet).toContainText(TITLE);
    await sheet.getByRole('button', { name: 'Edit' }).click();
    await page.getByLabel('Title').fill(`${TITLE} edited`);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('button', { name: new RegExp(`${TITLE} edited`) }).first()).toBeVisible();
  });

  await test.step('mark it done', async () => {
    await page.getByRole('button', { name: new RegExp(`${TITLE} edited`) }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Mark done' }).click();
    // The item turns gray; no toast or Undo for done.
    await expect(page.getByRole('button', { name: new RegExp(`${TITLE} edited.*done`) }).first()).toBeVisible();
    await expect(page.locator('.toast')).toHaveCount(0);
    await page.getByRole('button', { name: new RegExp(`${TITLE} edited`) }).first().click();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Mark not done' })).toBeVisible();
  });

  await test.step('Cancel asks before dropping unsaved changes', async () => {
    await page.getByRole('dialog').getByRole('button', { name: 'Edit' }).click();
    await page.getByLabel('Title').fill(`${TITLE} not saved`);
    page.removeAllListeners('dialog');
    let asked = '';
    page.once('dialog', (d) => ((asked = d.message()), void d.dismiss()));
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect.poll(() => asked).toContain('without saving');
    await expect(page).toHaveURL(/\/events\//);
    page.once('dialog', (d) => void d.accept());
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page).not.toHaveURL(/\/events\//);
    page.on('dialog', (d) => d.accept());
  });

  await test.step('delete it', async () => {
    const popup = page.getByRole('dialog');
    if (!(await popup.isVisible())) await page.getByRole('button', { name: new RegExp(`${TITLE} edited`) }).first().click();
    await popup.getByRole('button', { name: 'Edit' }).click();
    await page.getByRole('button', { name: /Delete event/ }).click();
    // The form navigates back only after the delete went through.
    await expect(page).not.toHaveURL(/\/events\//);
    await expect(page.getByRole('button', { name: new RegExp(`${TITLE} edited`) })).toHaveCount(0);
    const { count } = await service.from('events').select('id', { count: 'exact', head: true }).eq('user_id', DEV_USER_ID).like('title', `${TITLE}%`);
    expect(count).toBe(0);
  });
});

test('Canvas card: Sync in the corner, the saved link opens to change it, course names stay clear of the select', async ({ page }) => {
  const COURSE = { canvas_course_id: 990101, name: 'ENGW1111FirstYearWritingSEC04.202730', user_id: DEV_USER_ID };
  await service.from('canvas_courses').delete().eq('user_id', DEV_USER_ID).eq('canvas_course_id', COURSE.canvas_course_id);
  await service.from('canvas_courses').insert(COURSE);
  try {
    await signIn(page);
    await page.goto('/settings');
    const card = page.locator('#canvas');
    const head = card.locator('.card-head');
    // Not connected (sample data here): Sync now and when it last checked sit in the header; three steps; the field.
    await expect(card.getByText('Not connected', { exact: true })).toBeVisible();
    await expect(head.getByRole('button', { name: 'Sync now' })).toBeVisible();
    await expect(head).toContainText(/Checked /);
    await expect(card.locator('.canvas-steps > li')).toHaveText([/open Calendar/, /choose Calendar Feed and copy the link/, /Paste it here/]);
    await expect(card.getByRole('button', { name: 'Connect' })).toBeDisabled();
    await card.getByLabel('Calendar Feed link').fill('https://example.instructure.com/feeds/calendars/user_abc.ics');
    await expect(card.getByRole('button', { name: 'Connect' })).toBeEnabled();

    // Connected (a real link needs Canvas, so the status call is faked).
    await page.route('**/api/canvas-feed', (r) => r.request().method() === 'GET'
      ? r.fulfill({ json: { connected: true, usingFixtures: false, hint: 'example.instructure.com/feeds/calendars/…c123.ics' } })
      : r.fallback());
    await page.reload();
    await expect(card.getByText('Connected', { exact: true })).toBeVisible();
    await expect(head.getByRole('button', { name: 'Sync now' })).toBeVisible();
    await expect(card.locator('.canvas-steps, .pref-row')).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Replace' })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Disconnect Canvas' })).toHaveCount(0);
    // The saved link is the box itself: tapping it opens the field, with Cancel and Disconnect Canvas under it.
    const saved = card.getByRole('button', { name: 'Change Calendar Feed link' });
    await expect(saved).toContainText('example.instructure.com/feeds/calendars/…c123.ics');
    await saved.click();
    await expect(card.getByLabel('New Calendar Feed link')).toBeFocused();
    await expect(card.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await expect(card.getByRole('button', { name: 'Disconnect Canvas' })).toBeVisible();
    await card.getByRole('button', { name: 'Cancel' }).click();
    await expect(saved).toBeFocused();
    await expect(card.getByRole('button', { name: 'Disconnect Canvas' })).toHaveCount(0);

    // Courses: no explanation paragraph, and a long one-word course name never runs under its select.
    await card.locator('.course-matches summary').click();
    await expect(card.getByText(/Match each Canvas course/)).toHaveCount(0);
    const row = card.locator('.course-match').filter({ hasText: COURSE.name });
    const name = (await row.locator('.course-name').boundingBox())!;
    const select = (await row.getByRole('combobox').boundingBox())!;
    const overlaps = name.x < select.x + select.width && select.x < name.x + name.width && name.y < select.y + select.height && select.y < name.y + name.height;
    expect(overlaps).toBe(false);
    expect(await row.locator('.course-name').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  } finally {
    await service.from('canvas_courses').delete().eq('user_id', DEV_USER_ID).eq('canvas_course_id', COURSE.canvas_course_id);
  }
});

test('review list: reject, undo, reject all', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  // A fresh Canvas state, so Sync now finds the 8 built-in sample items.
  await service.from('review_items').delete().eq('user_id', DEV_USER_ID);
  await service.from('coursework').delete().eq('user_id', DEV_USER_ID).not('canvas_assignment_id', 'is', null);
  await service.from('canvas_courses').delete().eq('user_id', DEV_USER_ID);
  await signIn(page);

  await page.getByRole('link', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Synced' })).toContainText('8 new');
  // New Inbox items get a notification that leaves on its own when its View button's countdown (6 seconds) runs out.
  const notice = page.locator('.toast').filter({ hasText: 'in your Inbox' });
  await expect(notice).toContainText('8 new items in your Inbox');
  await expect(notice.getByRole('button', { name: 'View' })).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(notice).toHaveCount(0, { timeout: 10_000 });

  await page.getByRole('link', { name: /^Inbox/ }).first().click();
  const cards = page.locator('.review-item');
  await expect(cards).toHaveCount(8);

  // No class headers: each card carries its class.
  await expect(page.locator('.section-title')).toHaveCount(0);
  await expect(cards.first().locator('.class-tag')).toBeVisible();

  await cards.first().getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(cards).toHaveCount(7);
  await expect(page.locator('.toast .toast-action')).not.toHaveClass(/item-color/); // a reject stays yellow
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(cards).toHaveCount(8);

  // Approving one: its Undo takes the class's color.
  await cards.first().getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(cards).toHaveCount(7);
  await expect(page.locator('.toast').filter({ hasText: 'Approved' }).locator('.toast-action')).toHaveClass(/item-color/);
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(cards).toHaveCount(8);

  await page.getByRole('button', { name: 'Reject all' }).click();
  await expect(page.getByText('All caught up')).toBeVisible();
  await expect(page.getByText('New and changed')).toHaveCount(0);
  // Rejected Canvas items stay rejected, so checking again finds nothing new.
  await page.getByRole('button', { name: /Check Canvas now/ }).click();
  await expect(page.getByRole('button', { name: 'Nothing new' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Check Canvas now/ })).toBeVisible({ timeout: 5000 });
});

test('a past-due syllabus item waits in the Inbox set to go in done; flipped off, it goes in not done', async ({ page }) => {
  const keys = ['syllabus:e2e-past-due-a', 'syllabus:e2e-past-due-b'];
  const MATH = 'c0000000-0000-0000-0000-000000000002';
  const due = zonedToUtc(addDays(todayIn('America/New_York'), -2), '23:59', 'America/New_York').toISOString();
  const titles = ['E2E Old Lab A', 'E2E Old Lab B'];
  await service.from('review_items').delete().eq('user_id', DEV_USER_ID).in('external_key', keys);
  await service.from('coursework').delete().eq('user_id', DEV_USER_ID).in('title', titles);
  await service.from('review_items').insert(keys.map((key, i) => ({
    user_id: DEV_USER_ID, source: 'syllabus', kind: 'coursework_new', class_id: MATH, external_key: key, fingerprint: key,
    payload: { title: titles[i], kind: 'assignment', class_id: MATH, due_at: due },
  })));
  try {
    await signIn(page);
    await page.getByRole('link', { name: /^Inbox/ }).first().click();
    const [a, b] = titles.map((t) => page.locator('.review-item', { hasText: t }));
    await expect(a.getByRole('button', { name: 'Past due' })).toHaveAttribute('aria-pressed', 'true');
    await b.getByRole('button', { name: 'Past due' }).click();
    await expect(b.getByRole('button', { name: 'Past due' })).toHaveAttribute('aria-pressed', 'false');
    for (const card of [a, b]) {
      await card.getByRole('button', { name: 'Approve', exact: true }).click();
      await expect(card).toHaveCount(0);
    }
    await expect.poll(async () => {
      const { data } = await service.from('coursework').select('title, is_completed').eq('user_id', DEV_USER_ID).in('title', titles).order('title');
      return data;
    }).toEqual([{ title: titles[0], is_completed: true }, { title: titles[1], is_completed: false }]);
  } finally {
    await service.from('review_items').delete().eq('user_id', DEV_USER_ID).in('external_key', keys);
    await service.from('coursework').delete().eq('user_id', DEV_USER_ID).in('title', titles);
  }
});

test('Inbox shows a Canvas quiz on a class day at the class’s time', async ({ page }) => {
  // CS 3500 meets Mondays 11:45am–1:25pm; Canvas says the quiz is due 11:59pm.
  let mon = addDays(todayIn('America/New_York'), 2);
  while (weekdayOf(mon) !== 1) mon = addDays(mon, 1);
  const key = 'canvas:e2e-class-day-quiz';
  await service.from('review_items').delete().eq('user_id', DEV_USER_ID).eq('external_key', key);
  await service.from('review_items').insert({
    user_id: DEV_USER_ID, source: 'canvas', kind: 'coursework_new', class_id: 'c0000000-0000-0000-0000-000000000001', external_key: key, fingerprint: key,
    payload: { title: 'E2E Quiz 9', kind: 'quiz', class_id: 'c0000000-0000-0000-0000-000000000001', due_at: zonedToUtc(mon, '23:59', 'America/New_York').toISOString() },
  });
  try {
    await signIn(page);
    await page.getByRole('link', { name: /^Inbox/ }).first().click();
    const card = page.locator('.review-item', { hasText: 'E2E Quiz 9' });
    await expect(card.locator('.review-meta')).toContainText('Quiz · in place of class');
    await expect(card.locator('.review-when')).toContainText(/Mon, \w+ \d+, 11:45\s?am/);
    await expect(card).not.toContainText('11:59');
  } finally {
    await service.from('review_items').delete().eq('user_id', DEV_USER_ID).eq('external_key', key);
  }
});

test('settings, scratch pad and keyboard add', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await signIn(page);

  await test.step('scratch pad saves as you type', async () => {
    if (phone(page)) await page.getByRole('button', { name: 'Scratch pad' }).click();
    else await page.getByRole('button', { name: 'Scratch pad' }).click();
    const pad = page.getByRole('dialog').getByLabel('Scratch pad');
    const before = await pad.inputValue();
    await pad.press('End');
    await pad.pressSequentially(' e2e');
    await expect(page.getByRole('dialog').getByRole('status')).toHaveText('Saved');
    await pad.fill(before);
    await expect(page.getByRole('dialog').getByRole('status')).toHaveText('Saved');
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  });

  if (phone(page)) {
    await test.step('phone: the scratch pad types on the notebook keyboard and sits above it', async () => {
      await page.getByRole('button', { name: 'Scratch pad' }).tap();
      const pad = page.getByRole('dialog').getByLabel('Scratch pad');
      const keys = page.locator('.phone-keys');
      await expect(keys).toBeVisible();
      await expect(pad).toHaveAttribute('inputmode', 'none');
      const before = await pad.inputValue();
      for (const k of ['space', 'z', 'q', 'add', 'j']) await keys.locator(`[data-k="${k}"], [data-ch="${k}"]`).tap();
      // After a sentence end the keyboard capitalizes the next letter, like iOS.
      const zq = /[.!?]$/.test(before) ? 'Zq' : 'zq';
      await expect(pad).toHaveValue(new RegExp(`^${before.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} ${zq}\\nJ$`));
      await expect(page.getByRole('dialog').getByRole('status')).toHaveText('Saved');
      const padBottom = (await pad.boundingBox())!.y + (await pad.boundingBox())!.height;
      expect(padBottom).toBeLessThanOrEqual((await keys.boundingBox())!.y);
      await pad.fill(before);
      await expect(page.getByRole('dialog').getByRole('status')).toHaveText('Saved');
      await page.getByRole('dialog').getByRole('button', { name: 'Close' }).tap();
      await expect(keys).toHaveCount(0);
    });
  }

  if (phone(page)) {
    await test.step('phone: the add sheet keyboard suggests a fix but never changes the typed word', async () => {
      await page.locator('.fab').tap();
      const keys = page.locator('.sketch-keys');
      for (const k of ['t', 'h', 'r']) await keys.locator(`[data-ch="${k}"]`).tap();
      // The fix is offered (so the word list has loaded) …
      await expect(keys.getByRole('group', { name: 'Suggestions' }).getByRole('button', { name: 'The', exact: true })).toBeVisible();
      // … but Space leaves the word as typed, and so does punctuation.
      await keys.locator('[data-k="space"]').tap();
      for (const k of ['t', 'h', 'r']) await keys.locator(`[data-ch="${k}"]`).tap();
      await keys.locator('[data-k="mode"]').tap();
      await keys.locator('[data-ch="."]').tap();
      await expect(page.getByLabel('Quick add')).toHaveValue('Thr thr.');
      await page.getByRole('dialog').getByRole('button', { name: 'Close' }).tap();
    });
  }

  if (!phone(page)) {
    await test.step('the add field turns off the system keyboard’s autocorrect', async () => {
      await page.keyboard.press('n');
      await expect(page.getByLabel('Quick add')).toHaveAttribute('autocorrect', 'off');
      await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    });
    await test.step('N opens the add sheet; only its × closes it', async () => {
      await page.keyboard.press('n');
      await expect(page.getByLabel('Quick add')).toBeFocused();
      await page.keyboard.press('Escape');
      await page.mouse.click(8, 8); // the backdrop
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });
  }

  await test.step('settings sections and the subscription link', async () => {
    await page.getByRole('link', { name: 'Settings' }).first().click();
    for (const name of ['Canvas', 'Other apps', 'Calendar subscription', 'Preferences', 'Account']) {
      await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    }
    // The top bar is the title only; the email and Sign out share one row in the Account card.
    await expect(page.locator('.settings-bar').getByRole('button')).toHaveCount(0);
    const account = page.locator('.setting-card', { has: page.getByRole('heading', { name: 'Account', exact: true }) });
    const email = account.getByText('dev@penciled.local');
    const signOut = account.getByRole('button', { name: 'Sign out' });
    await expect(email).toBeVisible();
    await expect(signOut).toBeVisible();
    const [e, s] = [(await email.boundingBox())!, (await signOut.boundingBox())!];
    expect(e.x + e.width).toBeLessThanOrEqual(s.x);
    expect(e.y).toBeLessThan(s.y + s.height);
    expect(s.y).toBeLessThan(e.y + e.height);
    await page.getByRole('button', { name: 'Create subscription link' }).click();
    await expect(page.locator('#ics .secret')).toContainText('/api/ics');
    await expect(page.getByLabel('Time zone')).toHaveValue('America/New_York');
  });
});

const NY = 'America/New_York';
const WORK = 'E2E due item';
const firstClassId = async () => (await service.from('classes').select('id').eq('user_id', DEV_USER_ID).order('name').limit(1).single()).data!.id;
const cleanWork = () => service.from('coursework').delete().eq('user_id', DEV_USER_ID).like('title', `${WORK}%`);

test('Due soon drops what you mark done and gets it back when undone', async ({ page }) => {
  await cleanWork();
  const tomorrow = addDays(todayIn(NY), 1);
  await service.from('coursework').insert({ user_id: DEV_USER_ID, class_id: await firstClassId(), kind: 'assignment', title: WORK, due_at: zonedToUtc(tomorrow, '23:59', NY).toISOString(), source: 'manual' });
  try {
    await signIn(page);
    const due = page.getByRole('region', { name: 'Due soon' });
    await due.getByRole('button', { name: new RegExp(WORK) }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Mark done' }).click();
    await expect(due.getByRole('button', { name: new RegExp(WORK) })).toHaveCount(0);

    // Undone from the calendar, it's back in Due soon.
    await page.goto(`/?view=day&date=${tomorrow}`);
    await page.getByRole('button', { name: new RegExp(`${WORK}.*done`) }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Mark not done' }).click();
    await page.goto(`/?view=month&date=${tomorrow}`);
    await expect(page.getByRole('region', { name: 'Due soon' }).getByRole('button', { name: new RegExp(WORK) })).toBeVisible();
  } finally {
    await cleanWork();
  }
});

test('project progress is set on its sheet, saved, and not an edit', async ({ page }) => {
  await cleanWork();
  const tomorrow = addDays(todayIn(NY), 1);
  const { data } = await service.from('coursework').insert({ user_id: DEV_USER_ID, class_id: await firstClassId(), kind: 'project', title: WORK, due_at: zonedToUtc(tomorrow, '23:59', NY).toISOString(), source: 'manual', progress: 40 }).select('id').single();
  const progress = async () => (await service.from('coursework').select('progress, is_edited').eq('id', data!.id).single()).data;
  try {
    await signIn(page);
    await page.getByRole('region', { name: 'Due soon' }).getByRole('button', { name: new RegExp(WORK) }).click();
    const sheet = page.getByRole('dialog');
    const control = sheet.getByRole('group', { name: 'Progress' });
    await expect(sheet.locator('output.pc-value')).toHaveText('40%');
    await expect(control.getByRole('button', { pressed: true })).toHaveCount(4);
    // Two quick taps make one save: fill to 70%, then tap 70% again to step back to 60%.
    await control.getByRole('button', { name: '70%' }).click();
    await control.getByRole('button', { name: '70%' }).click();
    await expect(sheet.locator('output.pc-value')).toHaveText('60%');
    await expect.poll(progress).toEqual({ progress: 60, is_edited: false });
    // Closing right after a tap still saves it.
    await control.getByRole('button', { name: '100%' }).click();
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect.poll(progress).toEqual({ progress: 100, is_edited: false });
    await expect(sheet).toHaveCount(0);
    // Done, the sheet shows progress as a plain field instead.
    await page.goto(`/?view=day&date=${tomorrow}`);
    await page.getByRole('button', { name: new RegExp(WORK) }).first().click();
    await expect(sheet.locator('output.pc-value')).toHaveText('Finished');
    await sheet.getByRole('button', { name: 'Mark done' }).click();
    await expect(sheet).toHaveCount(0);
    await page.getByRole('button', { name: new RegExp(`${WORK}.*done`) }).first().click();
    await expect(sheet.getByRole('group', { name: 'Progress' })).toHaveCount(0);
    await expect(sheet.getByText('100%')).toBeVisible();
  } finally {
    await cleanWork();
  }
});

test('project progress on the class page: a failed save puts the saved value back', async ({ page }) => {
  await cleanWork();
  const classId = await firstClassId();
  const { data } = await service.from('coursework').insert({ user_id: DEV_USER_ID, class_id: classId, kind: 'project', title: WORK, due_at: zonedToUtc(addDays(todayIn(NY), 3), '23:59', NY).toISOString(), source: 'manual', progress: 30 }).select('id').single();
  const progress = async () => (await service.from('coursework').select('progress').eq('id', data!.id).single()).data?.progress;
  try {
    await signIn(page);
    await page.goto(`/classes/${classId}`);
    await page.getByRole('region', { name: 'Coursework' }).getByRole('button', { name: new RegExp(WORK) }).click();
    const sheet = page.getByRole('dialog');
    const control = sheet.getByRole('group', { name: 'Progress' });
    await expect(sheet.locator('output.pc-value')).toHaveText('30%');
    // The write fails: the bar goes back to 30% and says so.
    await page.route('**/rest/v1/coursework*', (route) => route.request().method() === 'PATCH' ? route.fulfill({ status: 500, body: '{"message":"nope"}' }) : route.fallback());
    await control.getByRole('button', { name: '80%' }).click();
    await expect(sheet.getByRole('alert')).toHaveText(/Couldn’t save that/);
    await expect(sheet.locator('output.pc-value')).toHaveText('30%');
    // Back online it saves.
    await page.unroute('**/rest/v1/coursework*');
    await control.getByRole('button', { name: '50%' }).click();
    await expect(sheet.getByRole('alert')).toHaveCount(0);
    await expect.poll(progress).toBe(50);
  } finally {
    await cleanWork();
  }
});

test('week view: 11:59pm work stays on its day, overnight and multi-day events', async ({ page }) => {
  test.skip(phone(page), 'the hour grid is the laptop week view');
  await cleanWork();
  await service.from('events').delete().eq('user_id', DEV_USER_ID).like('title', `${TITLE}%`);
  const today = todayIn(NY);
  const ev = (title: string, date: string, time: string, duration_minutes: number) =>
    ({ user_id: DEV_USER_ID, title, starts_at: zonedToUtc(date, time, NY).toISOString(), duration_minutes, repeat: 'once' as const, weekdays: [], source: 'manual' as const });
  await service.from('events').insert([ev(`${TITLE} overnight`, today, '23:59', 60), ev(`${TITLE} trip`, today, '09:00', 3 * 1440)]);
  await service.from('coursework').insert({ user_id: DEV_USER_ID, class_id: await firstClassId(), kind: 'exam', title: WORK, due_at: zonedToUtc(today, '23:59', NY).toISOString(), duration_minutes: 120, source: 'manual' });
  try {
    await signIn(page);
    // The day after today may fall in next week; day view on each side keeps this independent of the weekday.
    await page.goto(`/?view=day&date=${today}`);
    await expect(page.locator('.hg-block', { hasText: WORK })).toHaveCount(1);
    await expect(page.locator('.hg-block', { hasText: `${TITLE} overnight` })).toHaveCount(1);
    await expect(page.locator('.hg-span', { hasText: `${TITLE} trip` })).toHaveCount(1);
    // The exam ends with its day: its block's bottom is the grid's bottom, not past it.
    const [block, body] = await Promise.all([page.locator('.hg-block', { hasText: WORK }).boundingBox(), page.locator('.hg-body').boundingBox()]);
    expect(block!.y + block!.height).toBeLessThanOrEqual(body!.y + body!.height + 1);
    await page.goto(`/?view=day&date=${addDays(today, 1)}`);
    await expect(page.locator('.hg-block', { hasText: WORK })).toHaveCount(0);
    await expect(page.locator('.hg-block.cont-before', { hasText: `${TITLE} overnight` })).toHaveCount(1);
  } finally {
    await cleanWork();
    await service.from('events').delete().eq('user_id', DEV_USER_ID).like('title', `${TITLE}%`);
  }
});

test('a quiz in class takes the class’s place; deleting it brings the class back', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await cleanWork();
  // The next day MATH 2331 meets (Mon/Wed/Thu 10:30–11:35); the quiz says 10:40, a time inside class.
  const MATH_ID = 'c0000000-0000-0000-0000-000000000002';
  let day = addDays(todayIn(NY), 1);
  while (![1, 3, 4].includes(weekdayOf(day))) day = addDays(day, 1);
  await service.from('coursework').insert({ user_id: DEV_USER_ID, class_id: MATH_ID, kind: 'quiz', title: `${WORK} quiz`, due_at: zonedToUtc(day, '10:40', NY).toISOString(), source: 'manual' });
  try {
    await signIn(page);
    await page.goto(`/?view=day&date=${day}`);
    const item = (text: string) => page.locator('.hg-block, .agenda-item', { hasText: text }); // laptop grid, phone list
    const slot = /10:30am.*11:35am/;
    const quiz = item(`${WORK} quiz`);
    await expect(quiz).toContainText(slot);
    await expect(item('MATH 2331')).toHaveCount(0);
    await expect(item('CS 3500').first()).toBeVisible(); // other classes stay

    await quiz.click();
    await page.getByRole('dialog').getByRole('button', { name: 'Edit' }).click();
    await page.getByRole('button', { name: /Delete quiz/ }).click();
    await expect(page).not.toHaveURL(/\/coursework\//);
    await page.goto(`/?view=day&date=${day}`);
    await expect(item('MATH 2331')).toContainText(slot);
    await expect(item(`${WORK} quiz`)).toHaveCount(0);
  } finally {
    await cleanWork();
  }
});

test('manual exam or quiz: pick a class meeting, or start from the class on the calendar', async ({ page }) => {
  await cleanWork();
  const MATH_ID = 'c0000000-0000-0000-0000-000000000002'; // Mon/Wed/Thu 10:30–11:35
  let day = todayIn(NY);
  while (![1, 3, 4].includes(weekdayOf(day))) day = addDays(day, 1);
  const stored = async (title: string) => (await service.from('coursework').select('due_at, duration_minutes').eq('user_id', DEV_USER_ID).eq('title', title).single()).data!;
  const item = (text: string) => page.locator('.hg-block, .agenda-item', { hasText: text }); // laptop grid, phone list
  try {
    await signIn(page);
    // On a class day, an exam's untouched time is the class's.
    await page.goto(`/coursework/new?class=${MATH_ID}&date=${day}`);
    await page.getByRole('group', { name: 'Type' }).getByRole('button', { name: 'Exam' }).click();
    await expect(page.getByLabel('Start time')).toHaveValue('10:30');
    // Clearing the date (or typing half of it) leaves the form standing.
    await page.getByLabel('Exam date').fill('');
    await expect(page.getByRole('heading', { level: 1, name: 'New coursework' })).toBeVisible();
    await page.getByLabel('Exam date').fill(day);
    await page.getByRole('group', { name: 'Type' }).getByRole('button', { name: 'Assignment' }).click();
    await expect(page.getByLabel('Due time')).toHaveValue('23:59');

    // The form: a quiz for MATH 2331, then the first of its coming meetings.
    await page.goto(`/coursework/new?class=${MATH_ID}`);
    await page.getByRole('group', { name: 'Type' }).getByRole('button', { name: 'Quiz' }).click();
    const meetings = page.getByRole('group', { name: 'In place of class' });
    await meetings.getByRole('button').first().click();
    await expect(meetings.getByRole('button').first()).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Due time')).toHaveValue('10:30');
    await page.getByLabel('Title').fill(`${WORK} quiz`);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).not.toHaveURL(/\/coursework\//);
    expect(new Date((await stored(`${WORK} quiz`)).due_at).getTime()).toBe(zonedToUtc(day, '10:30', NY).getTime());
    await page.goto(`/?view=day&date=${day}`);
    await expect(item(`${WORK} quiz`)).toContainText(/10:30am.*11:35am/);
    await expect(item('MATH 2331')).toHaveCount(0);
    await cleanWork();

    // The calendar: the class's sheet opens the form with that meeting picked; a time typed inside class still takes it.
    await page.reload();
    await item('MATH 2331').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Exam or quiz' }).click();
    await expect(page.getByRole('group', { name: 'Type' }).getByRole('button', { name: 'Exam' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Start time')).toHaveValue('10:30');
    await expect(page.getByLabel('Length (minutes)')).toHaveValue('65');
    await page.getByLabel('Title').fill(`${WORK} exam`);
    await page.getByLabel('Start time').fill('10:40');
    await expect(page.getByRole('group', { name: 'In place of class' }).getByRole('button', { pressed: true })).toHaveCount(1);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).not.toHaveURL(/\/coursework\//);
    const exam = await stored(`${WORK} exam`);
    expect([new Date(exam.due_at).getTime(), exam.duration_minutes]).toEqual([zonedToUtc(day, '10:30', NY).getTime(), 65]);
  } finally {
    await cleanWork();
  }
});

test('classes page and class page: notebooks, then to-do and done work apart', async ({ page }) => {
  await cleanWork();
  const classId = await firstClassId();
  const soon = zonedToUtc(addDays(todayIn(NY), 3), '23:59', NY).toISOString();
  await service.from('coursework').insert([
    { user_id: DEV_USER_ID, class_id: classId, kind: 'assignment', title: `${WORK} open`, due_at: soon, source: 'manual', is_completed: false, completed_at: null },
    { user_id: DEV_USER_ID, class_id: classId, kind: 'quiz', title: `${WORK} finished`, due_at: soon, source: 'manual', is_completed: true, completed_at: new Date().toISOString() },
  ]);
  try {
    await signIn(page);
    await page.goto('/classes');
    // The class's notebook lists its open work, not the finished work, and opens the class.
    const notebook = page.locator(`a.notebook[href="/classes/${classId}"]`);
    await expect(notebook.getByText(`${WORK} open`)).toBeVisible();
    await expect(notebook.getByText(`${WORK} finished`)).toHaveCount(0);
    await notebook.click();
    await expect(page).toHaveURL(new RegExp(`/classes/${classId}$`));
    const work = page.getByRole('region', { name: 'Coursework' });
    await expect(work.getByRole('heading', { name: /^(This|Next) week$/ }).first()).toBeVisible();
    await expect(work.getByText(`${WORK} open`)).toBeVisible();
    await expect(work.getByText(`${WORK} finished`)).toHaveCount(0);
    await page.getByRole('button', { name: /^Done/ }).click();
    await expect(page).toHaveURL(/show=done/); // Back from an item returns to Done
    await expect(work.getByText(`${WORK} finished`)).toBeVisible();
    await expect(work.getByText(`${WORK} open`)).toHaveCount(0);
    // Clicking work opens the same kind of sheet as the calendar: mark done or not done, or edit.
    await work.getByRole('button', { name: new RegExp(`${WORK} finished`) }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByRole('button', { name: 'Edit' })).toBeVisible();
    await sheet.getByRole('button', { name: 'Mark not done' }).click();
    await expect(work.getByText(`${WORK} finished`)).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Edit class' })).toBeVisible();
  } finally {
    await cleanWork();
  }
});

test('classes page: the semester header is one compact row, and its menu opens on screen', async ({ page }) => {
  await signIn(page);
  await page.goto('/classes');
  // The tab names the semester; the row under it holds its dates, "…" and New class, side by side at every width.
  await expect(page.getByRole('heading', { level: 2, name: 'Current semester' })).toBeAttached();
  const row = page.locator('.semester-row');
  const dates = row.locator('.semester-row-dates');
  const more = row.getByRole('button', { name: 'Current semester options' });
  const add = row.getByRole('link', { name: 'New class' });
  await expect(add).toBeVisible();
  const middle = async (l: typeof row) => { const b = (await l.boundingBox())!; return b.y + b.height / 2; };
  const center = await middle(more);
  expect(Math.abs((await middle(dates)) - center)).toBeLessThan(8);
  expect(Math.abs((await middle(add)) - center)).toBeLessThan(8);
  expect((await row.boundingBox())!.height).toBeLessThanOrEqual(52);
  // Long dates wrap; they never run under the buttons, even on a small phone.
  await page.setViewportSize({ width: 320, height: 700 });
  for (const half of await dates.locator('span').all()) {
    const b = (await half.boundingBox())!;
    expect(b.x + b.width).toBeLessThanOrEqual((await more.boundingBox())!.x);
  }
  const addBox = (await add.boundingBox())!;
  expect(addBox.x + addBox.width).toBeLessThanOrEqual(320);
  expect((await row.boundingBox())!.height).toBeLessThanOrEqual(52);
  // New class matches "+ Coursework" on the class page.
  await expect(add).toHaveClass(/\bbtn primary small\b/);

  await more.click();
  const panel = row.locator('.menu-panel');
  await expect(panel.getByRole('button', { name: /Archive semester/ })).toBeVisible();
  await expect(panel.getByRole('button', { name: /Add semester/ })).toBeVisible();
  const box = (await panel.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await panel.getByRole('link', { name: /Edit semester/ }).click();
  await expect(page).toHaveURL(/\/semesters\/a0000000-0000-0000-0000-000000000001$/);
});

test('new class from its syllabus: the tile opens a filled form, Save attaches the file and queues its dates', async ({ page }) => {
  const NAME = 'ZZZZ 9999 E2E Physics';
  const cleanup = async () => {
    const { data } = await service.from('classes').select('id').eq('user_id', DEV_USER_ID).eq('name', NAME);
    for (const { id } of data ?? []) await service.storage.from('syllabi').remove([`${DEV_USER_ID}/${id}/e2e-syllabus.pdf`]);
    await service.from('classes').delete().eq('user_id', DEV_USER_ID).eq('name', NAME); // cascades its patterns and review items
  };
  await cleanup();
  const pdf = makePdf([
    `${NAME} - Spring 2027`, 'Instructor: Dr. Test Person', 'Email: t.person@example.edu',
    'Lectures: MWF 10:30-11:35am in Snell Library 108', 'Office Hours: Thursdays 3-4pm in Dana 112', 'Midterm 1: February 18 at 6:00pm',
  ]);
  try {
    await signIn(page);
    // Dropped (here: chosen) on the Classes page's syllabus tile, it opens the New class form and fills it in.
    await page.goto('/classes');
    await page.locator('.notebook-add input[type=file]').setInputFiles({ name: 'e2e-syllabus.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf) });
    await expect(page).toHaveURL(/\/classes\/new\?semester=/);
    await expect(page.locator('.syllabus-drop-status')).toContainText('Filled in from e2e-syllabus.pdf');
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue(NAME);
    await expect(page.getByPlaceholder('Building and room')).toHaveValue('Snell Library 108');
    await expect(page.getByLabel('Teacher’s name')).toHaveValue('Dr. Test Person');
    await expect(page.getByRole('group', { name: 'Office hours 1' }).getByLabel('Location')).toHaveValue('Dana 112');

    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: NAME })).toBeVisible();
    // On phones the class details start folded behind a Details row.
    if (phone(page)) await page.getByRole('button', { name: /Details/ }).click();
    await expect(page.getByRole('link', { name: 'e2e-syllabus.pdf' })).toBeVisible();
    const { data: cls } = await service.from('classes').select('id, class_patterns(kind, weekdays)').eq('user_id', DEV_USER_ID).eq('name', NAME).single();
    expect(cls!.class_patterns).toEqual(expect.arrayContaining([{ kind: 'meeting', weekdays: [1, 3, 5] }, { kind: 'office_hours', weekdays: [4] }]));
    // The exam goes to the review list in the background, never straight onto the calendar.
    await expect.poll(async () => (await service.from('review_items').select('kind').eq('class_id', cls!.id).eq('source', 'syllabus')).data?.map((r) => r.kind)).toEqual(['coursework_new']);
    // Back on Classes, its notebook shows the course code over the title.
    await page.getByRole('link', { name: 'Classes', exact: true }).first().click();
    await expect(page.locator('a.notebook', { hasText: 'E2E Physics' })).toContainText('ZZZZ 9999');
  } finally {
    await cleanup();
  }
});

test('light and dark: light by default, the choice follows the account', async ({ page }) => {
  await service.from('profiles').update({ theme: 'light' }).eq('user_id', DEV_USER_ID);
  try {
    await signIn(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await openAddSheet(page);
    await expect(page.getByRole('dialog').getByRole('link', { name: 'Class' })).toHaveCount(0); // classes are added on Classes
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await page.getByRole('link', { name: 'Settings' }).first().click();
    await page.getByRole('group', { name: 'Appearance' }).getByRole('button', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect.poll(async () => (await service.from('profiles').select('theme').eq('user_id', DEV_USER_ID).single()).data?.theme).toBe('dark');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  } finally {
    await service.from('profiles').update({ theme: 'light' }).eq('user_id', DEV_USER_ID);
  }
});

// iOS 26 colors the status bar from the fixed element at the middle of the top edge (WebKit hit-tests it ignoring
// pointer-events). That must always be .status-tint, so no popup, dim or loader can recolor the bar on its own: it is the
// page color, and while a popup is open the dimmed page color, fading with the dim frame by frame (a frame ahead, since
// the bar shows it a frame late). WebKit reads the strip only in frames where a fixed element goes in or out, so while it
// fades .status-nudge goes in or out every frame (src/lib/status-bar.ts).
async function topEdgeColor(page: Page) {
  return page.evaluate(() => {
    const ignore = document.createElement('style');
    ignore.textContent = '* { pointer-events: auto !important; }';
    document.head.append(ignore);
    const hit = document.elementFromPoint(innerWidth / 2, 4);
    ignore.remove();
    return hit?.classList.contains('status-tint') ? getComputedStyle(hit).backgroundColor : `hit ${hit?.className}`;
  });
}

type Frame = { strip: number[]; page: number[]; popup: boolean; nudge: boolean; pending: boolean };

/** Notes, every frame from now on, the strip's color and the page's color under the dim (the backdrop over --paper). */
async function watchFrames(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { frames: Frame[]; frameLoop: number };
    const rgba = (css: string) => {
      const n = css.match(/-?[\d.]+(e-?\d+)?/g)!.map(Number);
      return css.startsWith('color(') ? [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1] : [n[0], n[1], n[2], n[3] ?? 1];
    };
    const strip = document.querySelector('.status-tint')!;
    const nudge = document.querySelector<HTMLElement>('.status-nudge')!;
    w.frames = [];
    const tick = () => {
      const paper = rgba(getComputedStyle(document.body).backgroundColor);
      const backdrop = document.querySelector('.modal-backdrop');
      let under = paper.slice(0, 3);
      if (backdrop) {
        const style = getComputedStyle(backdrop);
        const dim = rgba(style.backgroundColor);
        const k = dim[3] * Number(style.opacity);
        under = under.map((c, i) => c * (1 - k) + dim[i] * k);
      }
      w.frames.push({ strip: rgba(getComputedStyle(strip).backgroundColor).slice(0, 3), page: under, popup: !!backdrop, nudge: nudge.hidden === true, pending: strip.getAnimations().some((a) => a.pending) });
      w.frameLoop = requestAnimationFrame(tick);
    };
    cancelAnimationFrame(w.frameLoop);
    w.frameLoop = requestAnimationFrame(tick);
  });
}
const frames = (page: Page) => page.evaluate(() => (window as unknown as { frames: Frame[] }).frames);

/** Every frame, the strip is never behind the page under the dim: it leads by about a frame (--bar-lead, as WebKit's bar
 * shows it a frame late), so it sits between the page's color now and two frames on, to within a level. At rest the
 * two are the same. Frames before the fade has started (pending) are skipped: the strip already shows its lead there. */
function expectInStep(seen: Frame[], tolerance = 1.5) {
  const off = seen.filter((f, i) => {
    if (f.pending) return false;
    const ahead = seen[Math.min(i + 2, seen.length - 1)].page;
    return f.strip.some((c, j) => c < Math.min(f.page[j], ahead[j]) - tolerance || c > Math.max(f.page[j], ahead[j]) + tolerance);
  });
  expect(off.map((f) => `strip ${f.strip.map(Math.round)} page ${f.page.map(Math.round)}`)).toEqual([]);
  const last = seen.at(-1)!;
  expect(last.strip.every((c, j) => Math.abs(c - last.page[j]) <= 1.5), `at rest: strip ${last.strip} page ${last.page}`).toBe(true);
}
/** The strip was fading (strictly between its two colors) for at least `n` frames, and the nudge went in or out in each. */
function expectFollowed(seen: Frame[], n: number) {
  const fading = seen.map((f, i) => ({ f, i })).filter(({ f }) => f.strip[0] > 158 && f.strip[0] < 251);
  expect(fading.length).toBeGreaterThanOrEqual(n);
  for (const { i } of fading.slice(1)) expect(seen[i].nudge, `nudge toggled at frame ${i}`).not.toBe(seen[i - 1].nudge);
}

test('the status bar is the page color, and dims and undims with a popup, frame by frame', async ({ page }) => {
  await signIn(page);
  const paper = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(await topEdgeColor(page)).toBe(paper);

  // Nothing is stacked above the strip, and it paints nothing.
  const above = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('body *')].filter((el) => !el.classList.contains('status-tint') && Number(getComputedStyle(el).zIndex) >= 2147483647).length,
  );
  expect(above).toBe(0);
  await expect(page.locator('.status-tint')).toHaveCSS('background-clip', 'text');
  // WebKit skips edge elements 10px tall or less; the nudge is thinner than that, so it is never read itself.
  expect((await page.locator('.status-tint').boundingBox())!.height).toBeGreaterThan(12);
  await expect(page.locator('.status-nudge')).toHaveCSS('position', 'fixed');
  await expect(page.locator('.status-nudge')).toHaveCSS('height', '1px');

  // At rest the nudge stays put: it only moves while the strip fades.
  await watchFrames(page);
  await page.waitForTimeout(150);
  expect(new Set((await frames(page)).map((f) => f.nudge)).size).toBe(1);

  // Opening: the strip fades to the dimmed page color with the backdrop's fade.
  await openAddSheet(page);
  await page.waitForTimeout(400);
  let seen = await frames(page);
  expectInStep(seen);
  expectFollowed(seen, 4);
  expect(await topEdgeColor(page)).not.toBe(paper);
  // Once still, the nudge stops (one more move so WebKit reads the final color).
  const settled = seen.slice(-8).map((f) => f.nudge);
  expect(new Set(settled).size).toBe(1);

  // Closing: on the phone the × carries the sheet down and the dim clears as it goes, the strip with it; on the laptop
  // both go at once.
  await watchFrames(page);
  await page.locator('.modal .close').click();
  if (phone(page)) {
    // The page's dim really fades (no other transition rule on the backdrop may drop its background-color one).
    await page.waitForTimeout(100);
    const alpha = await page.evaluate(() => Number(getComputedStyle(document.querySelector('.modal-backdrop')!).backgroundColor.match(/[\d.]+/g)![3] ?? 1));
    expect(alpha).toBeGreaterThan(0);
    expect(alpha).toBeLessThan(0.44);
    // The strip's fade and the dim's start in the same frame (the strip's lead is a negative delay, not a later start).
    const starts = await page.evaluate(() =>
      [document.querySelector('.status-tint')!, document.querySelector('.modal-backdrop')!].map((el) => (el.getAnimations().find((a) => (a as CSSTransition).transitionProperty === 'background-color') as CSSTransition | undefined)?.startTime),
    );
    expect(starts[0]).not.toBeUndefined();
    expect(starts[0]).toBe(starts[1]);
  }
  await expect(page.locator('.modal')).toHaveCount(0);
  await page.waitForTimeout(100);
  seen = await frames(page);
  expectInStep(seen);
  if (phone(page)) expectFollowed(seen, 8);
  expect(await topEdgeColor(page)).toBe(paper);

  if (phone(page)) {
    // Wanted again mid-close (a failed add): the dim and the strip turn around together.
    await openAddSheet(page);
    await page.waitForTimeout(400);
    await watchFrames(page);
    await page.locator('.modal .close').click();
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      // As fab-morph's morphOpen does when a close is interrupted.
      document.querySelector('.modal-backdrop')!.classList.remove('leaving');
    });
    await page.waitForTimeout(300);
    seen = await frames(page);
    // Turning around shortens the strip's lead with its reversed fade: a few levels off for a frame or two.
    expectInStep(seen, 6);
    expect(seen.at(-1)!.popup).toBe(true);
  }

  // Dark paper: the dim's own color, so nothing changes; the dimmed color is still the page under the dim.
  const dimmedMatches = await page.evaluate(() => {
    const out: boolean[] = [];
    for (const theme of ['light', 'dark']) {
      document.documentElement.dataset.theme = theme;
      const probe = document.createElement('div');
      probe.style.backgroundColor = 'var(--paper-dimmed)';
      document.body.append(probe);
      const [r, g, b] = getComputedStyle(probe).backgroundColor.match(/[\d.]+/g)!.map(Number);
      const [pr, pg, pb] = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g)!.map(Number);
      probe.remove();
      const mix = (p: number, d: number) => p * 0.56 + d * 0.44;
      out.push(Math.abs(r - mix(pr, 37)) < 1 && Math.abs(g - mix(pg, 37)) < 1 && Math.abs(b - mix(pb, 35)) < 1);
    }
    document.documentElement.dataset.theme = 'light';
    return out;
  });
  expect(dimmedMatches).toEqual([true, true]);
});

test('phone: opening the add sheet never scrolls the page behind it', async ({ page }) => {
  test.skip(!phone(page), 'phone only');
  await signIn(page);
  // Room to scroll, whatever this month holds.
  const y = await page.evaluate(() => {
    document.body.style.minHeight = '3000px';
    window.scrollTo({ top: 200, behavior: 'instant' });
    return window.scrollY;
  });
  expect(y).toBe(200);
  await openAddSheet(page);
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
  // As iOS does to reveal a focused field: put back.
  await page.evaluate(() => window.scrollBy({ top: 300, behavior: 'instant' }));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y);
  await page.getByRole('dialog', { name: 'Add' }).getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog', { name: 'Add' })).toBeHidden();
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
});

test('a class that meets twice a day: a quiz in the 3pm meeting takes only that one', async ({ page }) => {
  const NAME = 'E2E Twice Quiz Class';
  const day = addDays(todayIn(NY), 1);
  await service.from('classes').delete().eq('user_id', DEV_USER_ID).eq('name', NAME);
  const { data: cls, error } = await service.from('classes')
    .insert({ user_id: DEV_USER_ID, semester_id: 'a0000000-0000-0000-0000-000000000001', name: NAME, start_date: addDays(day, -30), end_date: addDays(day, 30) })
    .select('id').single();
  if (error) throw error;
  await service.from('class_patterns').insert([
    { user_id: DEV_USER_ID, class_id: cls.id, weekdays: [weekdayOf(day)], start_time: '09:00', end_time: '10:00' },
    { user_id: DEV_USER_ID, class_id: cls.id, weekdays: [weekdayOf(day)], start_time: '15:00', end_time: '16:00' },
  ]);
  try {
    await signIn(page);
    await page.goto(`/?view=day&date=${day}`);
    const meetings = page.getByRole('button', { name: new RegExp(`${NAME}(?! quiz)`) });
    await expect(meetings).toHaveCount(2);
    await meetings.last().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Exam or quiz' }).click();
    // Both of that day's meetings are offered; the 3pm one is picked.
    const chips = page.getByRole('group', { name: 'In place of class' });
    await expect(chips.getByRole('button', { name: /, 9am$/ }).first()).toBeVisible();
    await expect(chips.getByRole('button', { pressed: true })).toHaveText(/, 3pm$/);
    await page.getByRole('group', { name: 'Type' }).getByRole('button', { name: 'Quiz' }).click();
    await page.getByLabel('Title').fill(`${NAME} quiz`);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).not.toHaveURL(/\/coursework\//);

    await page.goto(`/?view=day&date=${day}`);
    // The quiz's block, ending at 4pm (on a laptop, Due soon lists it too, as "… quiz Tomorrow, 3pm").
    await expect(page.getByRole('button', { name: new RegExp(`${NAME} quiz.* 4pm$`) })).toBeVisible();
    await expect(meetings).toHaveCount(1); // the 9am meeting
    // "Canceled tomorrow" now marks only the 9am meeting: the 3pm one is the quiz.
    await openAddSheet(page);
    await page.getByLabel('Quick add').fill(`${NAME} class canceled tomorrow`);
    await page.getByLabel('Quick add').press('Enter');
    await expect(page.locator('.toast')).toContainText('Marked done');
    await expect.poll(async () => (await service.from('occurrence_completions').select('occurrence_time').eq('class_id', cls.id)).data).toEqual([{ occurrence_time: '09:00:00' }]);
  } finally {
    await service.from('classes').delete().eq('user_id', DEV_USER_ID).eq('name', NAME);
  }
});

test('a class that meets twice a day: Mark done (the main button) marks only the meeting tapped', async ({ page }) => {
  const NAME = 'E2E Twice A Day';
  const day = addDays(todayIn(NY), 1);
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  await service.from('classes').delete().eq('user_id', DEV_USER_ID).eq('name', NAME);
  const { data: cls, error } = await service.from('classes')
    .insert({ user_id: DEV_USER_ID, semester_id: 'a0000000-0000-0000-0000-000000000001', name: NAME, start_date: addDays(day, -30), end_date: addDays(day, 30) })
    .select('id').single();
  if (error) throw error;
  await service.from('class_patterns').insert([
    { user_id: DEV_USER_ID, class_id: cls.id, weekdays: [weekday], start_time: '09:00', end_time: '10:00' },
    { user_id: DEV_USER_ID, class_id: cls.id, weekdays: [weekday], start_time: '15:00', end_time: '16:00' },
  ]);
  try {
    await signIn(page);
    await page.goto(`/?view=day&date=${day}`);
    const meetings = page.getByRole('button', { name: new RegExp(NAME) });
    await expect(meetings).toHaveCount(2);
    await meetings.first().click();
    const sheet = page.getByRole('dialog');
    // Mark done is the main button; Open class is one of the smaller ones.
    await expect(sheet.locator('.done-btn.primary')).toHaveText(/Mark done/);
    await expect(sheet.locator('.secondary').getByRole('button', { name: 'Open class' })).toBeVisible();
    await sheet.locator('.done-btn').click();
    const done = page.getByRole('button', { name: new RegExp(`${NAME}.*done`) });
    await expect(done).toHaveCount(1);
    await expect(meetings).toHaveCount(2);

    // Quick add "canceled tomorrow" marks the rest of the day; its Undo takes back only that, not the 9am.
    await openAddSheet(page);
    await page.getByLabel('Quick add').fill(`${NAME} class canceled tomorrow`);
    await page.getByLabel('Quick add').press('Enter');
    await expect(done).toHaveCount(2);
    await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
    await expect(done).toHaveCount(1);
    const { data: rows } = await service.from('occurrence_completions').select('occurrence_time').eq('class_id', cls.id);
    expect(rows).toEqual([{ occurrence_time: '09:00:00' }]);

    // The 3pm meeting is still open.
    await meetings.last().click();
    await expect(sheet.locator('.done-btn')).toHaveText(/Mark done/);
    await sheet.getByRole('button', { name: 'Open class' }).click();
    await expect(page).toHaveURL(new RegExp(`/classes/${cls.id}$`));
  } finally {
    await service.from('classes').delete().eq('id', cls.id);
  }
});

test('quick-add toast: names fields copied from past events, but never the color', async ({ page }) => {
  const PARTY = 'E2E toast party';
  const clean = () => service.from('events').delete().eq('user_id', DEV_USER_ID).eq('source', 'quick_add').or(`title.like.${PARTY}%,title.eq.Generate club meeting`);
  await clean();
  try {
    await signIn(page);
    const toast = page.locator('.toast');
    // Only the color was filled (from the saved "Parties" color): no note at all.
    await openAddSheet(page);
    await page.getByLabel('Quick add').fill(`${PARTY} tomorrow 9pm`);
    await page.getByLabel('Quick add').press('Enter');
    await expect(toast).toContainText(`Added ${PARTY}`);
    await toast.getByRole('button', { name: 'Undo' }).focus(); // holds the toast's countdown
    await expect(toast).not.toContainText('Filled in');
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect(toast).toHaveCount(0);

    // Time, length, place and color come from past club meetings: the note lists all but the color.
    await page.reload();
    await expect(page.locator('.month')).toBeVisible();
    await openAddSheet(page);
    await page.getByLabel('Quick add').fill('Generate club meeting');
    await page.getByLabel('Quick add').press('Enter');
    await expect(toast).toContainText('Filled in from past events: time, duration, location');
    await toast.getByRole('button', { name: 'Undo' }).focus();
    await expect(toast).not.toContainText('color');
    await toast.getByRole('button', { name: 'Undo' }).click();
  } finally {
    await clean();
  }
});
