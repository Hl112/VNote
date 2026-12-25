/**
 * VNote end-to-end tests (Playwright + Electron).
 *
 * Phase 1 (no API keys, local mocks): onboarding, demo mode + simulated notes, history, export,
 *   tabbed settings, connection errors, invalid Soniox key handling.
 * Phase 2 (mock Soniox + mock Anthropic HTTP): live dual-channel capture, realtime translation
 *   turn building, auto analysis through the Claude SDK code path, final report, schema retry,
 *   refusal handling, persistence.
 * Phase 3/4: OpenAI-compatible and custom Anthropic-compatible AI notes + ModelPicker.
 * Phase 5: OpenAI-compatible STT + cloud translator (OpenAI & Anthropic protocols) + 144-model picker.
 * Phase 6: Local ASR (external engine mock) + local/cloud translator switch, custom models,
 *   install guides, WSL distro selector and the uninstall flow.
 * Phase 7: GitHub Copilot (SDK) AI notes provider via the fake backend (settings, models, token,
 *   quota/status, test connection, analysis, error fallback).
 * Phase 8: Multilingual meeting (vi <-> zh): language pair settings, locked/auto ASR language,
 *   ZH -> VI labels and Chinese <-> Vietnamese translator prompts.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';
import {
  startMockAnthropic,
  startMockLocalEngine,
  startMockOpenAi,
  startMockOpenAiStt,
  startMockSoniox,
  startMockTranslator
} from './mock-servers.mjs';

const ROOT = process.cwd();
const SHOTS = path.join(ROOT, '.e2e-tmp');
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
let failed = 0;

async function step(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    results.push({ name, ok: false });
    console.log(`  FAIL  ${name}`);
    console.log(String(err?.stack || err).split('\n').slice(0, 8).map((l) => `        ${l}`).join('\n'));
  }
}

function baseEnv(userData, extra = {}) {
  // Keep the E2E window hidden (no taskbar entry, no focus stealing) so test runs do not take
  // over the screen while you keep using the machine. Set VNOTE_E2E_HIDDEN=0 to watch the run.
  const env = {
    ...process.env,
    VNOTE_USER_DATA: userData,
    VNOTE_DEMO_FAST: '1',
    VNOTE_E2E_HIDDEN: process.env.VNOTE_E2E_HIDDEN === '0' ? '0' : '1',
    ...extra
  };
  delete env.ANTHROPIC_AUTH_TOKEN;
  if (!('ANTHROPIC_API_KEY' in extra)) delete env.ANTHROPIC_API_KEY;
  if (!('SONIOX_API_KEY' in extra)) delete env.SONIOX_API_KEY;
  if (!('ANTHROPIC_BASE_URL' in extra)) delete env.ANTHROPIC_BASE_URL;
  if (!('OPENAI_API_KEY' in extra)) delete env.OPENAI_API_KEY;
  if (!('OPENAI_BASE_URL' in extra)) delete env.OPENAI_BASE_URL;
  if (!('VNOTE_SONIOX_WS_URL' in extra)) delete env.VNOTE_SONIOX_WS_URL;
  for (const key of [
    'COPILOT_GITHUB_TOKEN',
    'GH_TOKEN',
    'GITHUB_TOKEN',
    'COPILOT_CLI_PATH',
    'COPILOT_HOME',
    'VNOTE_COPILOT_FAKE',
    'VNOTE_COPILOT_FAKE_MODE',
    'VNOTE_COPILOT_FAKE_LOGIN'
  ]) {
    if (!(key in extra)) delete env[key];
  }
  return env;
}

async function launch(userData, env) {
  const app = await electron.launch({ args: ['out/main/index.js'], cwd: ROOT, env });
  const page = await app.firstWindow();
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));
  await page.waitForSelector('.topbar', { timeout: 20000 });
  return { app, page, consoleErrors };
}

const meetingFiles = (userData) => {
  const dir = path.join(userData, 'meetings');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => path.join(dir, f));
};

async function waitForMeetingFile(userData, predicate, timeout = 4000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    for (const file of meetingFiles(userData)) {
      try {
        const snap = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (predicate(snap)) return snap;
      } catch {
        /* partially written; retry */
      }
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  return null;
}


async function waitUntil(predicate, timeout = 4000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, 60));
  }
  return false;
}

// ============================================================================
// Phase 1 — offline demo, settings, errors
// ============================================================================
console.log('\nPhase 1: demo mode, history, export, settings, error handling');
const userData1 = fs.mkdtempSync(path.join(os.tmpdir(), 'vnote-e2e-p1-'));
const mockSoniox1 = await startMockSoniox();
{
  const { app, page, consoleErrors } = await launch(
    userData1,
    baseEnv(userData1, { VNOTE_SONIOX_WS_URL: mockSoniox1.url, VNOTE_DEMO_SPEED: '0.18' })
  );

  await step('initial screen renders three panels with empty states', async () => {
    const titles = await page.locator('.panel-title').allTextContents();
    assert.equal(titles.length, 3);
    assert.ok(titles[0].includes('Phiên dịch trực tiếp'));
    assert.ok(titles[1].includes('Ghi chú cuộc họp'));
    assert.ok(titles[2].includes('Gợi ý AI'));
    assert.equal(await page.locator('.hero').count(), 1);
    assert.ok((await page.locator('.hero-callout').textContent()).includes('Chưa có khóa Soniox'));
    assert.ok((await page.locator('.suggestions-empty').textContent()).includes('Gợi ý AI cần cấu hình nhà cung cấp AI'));
    assert.ok((await page.locator('.notes-panel .note-banner').textContent()).includes('cần cấu hình nhà cung cấp AI'));
    await page.screenshot({ path: path.join(SHOTS, '01-initial.png') });
  });

  await step('layout fits at default and minimum window widths', async () => {
    const metrics = async () =>
      page.evaluate(() => {
        const r = (sel) => {
          const el = document.querySelector(sel);
          if (!el) return null;
          const b = el.getBoundingClientRect();
          return { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right, bottom: b.bottom };
        };
        return {
          inner: [innerWidth, innerHeight],
          docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          transcript: r('.transcript-panel'),
          notes: r('.notes-panel'),
          suggestions: r('.suggestions-panel'),
          pills: r('.channel-pills'),
          scroll: (() => {
            const el = document.querySelector('.transcript-scroll');
            return { sw: el.scrollWidth, cw: el.clientWidth, sh: el.scrollHeight, ch: el.clientHeight };
          })()
        };
      });

    const wide = await metrics();
    assert.equal(wide.docOverflow, 0);
    assert.ok(wide.pills.h <= 32, `channel pills should stay on one row, got ${wide.pills.h}`);
    assert.ok(wide.scroll.sh <= wide.scroll.ch + 4, `hero should fit without scrolling: ${wide.scroll.sh} > ${wide.scroll.ch}`);
    assert.ok(wide.suggestions.right <= wide.inner[0]);

    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].setSize(1120, 900);
    });
    await page.waitForTimeout(450);
    const narrow = await metrics();
    // setSize() uses outer window dimensions; the content area is slightly smaller than 1120x900.
    assert.ok(narrow.inner[0] >= 1090 && narrow.inner[0] <= 1125, `unexpected narrow viewport: ${narrow.inner}`);
    assert.equal(narrow.docOverflow, 0);
    assert.ok(narrow.pills.h <= 32, `pills wrap at min width: ${narrow.pills.h}`);
    assert.ok(narrow.suggestions.right <= narrow.inner[0]);
    assert.ok(narrow.transcript.w >= 400 && narrow.notes.w >= 300 && narrow.suggestions.w >= 270);
    await page.screenshot({ path: path.join(SHOTS, '02-layout-1120.png') });
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].setSize(1480, 940);
    });
    await page.waitForTimeout(400);
  });

  await step('starting without a Soniox key opens settings and explains why', async () => {
    await page.click('.btn-start');
    await page.waitForSelector('.settings-modal', { timeout: 5000 });
    assert.ok((await page.locator('.alert-banner .alert-text').textContent()).includes('Chưa cấu hình khóa Soniox'));
    assert.ok((await page.locator('.toast.is-error .toast-message').first().textContent()).includes('Chưa cấu hình khóa Soniox'));
    await page.screenshot({ path: path.join(SHOTS, '03-settings-missing-key.png') });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 3000 });
    const banner = await page.locator('.alert-banner .alert-text').textContent();
    assert.ok(banner.includes('Chưa cấu hình khóa Soniox'));
    await page.click('.alert-banner .icon-btn');
    await page.waitForSelector('.alert-banner', { state: 'detached', timeout: 3000 });
  });

  await step('demo streams bilingual turns into the live stage and transcript', async () => {
    await page.click('.btn-demo');
    await page.waitForSelector('.turn-card', { timeout: 8000 });
    assert.ok((await page.locator('.live-badge').textContent()).includes('DEMO'));
    assert.equal(await page.locator('.title-input').inputValue(), 'Demo: Triển khai thanh toán Q1 — Northwind');
    await page.waitForFunction(() => document.querySelectorAll('.turn-card').length >= 4, null, { timeout: 10000 });
    const first = await page.locator('.turn-card').first().innerText();
    assert.ok(first.includes('Đối tác'));
    assert.ok(first.includes('Thanks for joining, An.'));
    assert.ok(first.includes('Cảm ơn An đã tham gia.'));
  });

  await step('simulated notes and suggestions appear in demo mode without a Claude key', async () => {
    // While the demo keeps producing turns, the transcript must follow the newest one on its own
    // (no spurious "Có nội dung mới" button from programmatic scroll / scroll anchoring).
    await page.waitForFunction(
      () => {
        const el = document.querySelector('.transcript-scroll');
        return Boolean(el && el.scrollHeight > el.clientHeight + 80 && el.scrollHeight - el.scrollTop - el.clientHeight <= 2);
      },
      null,
      { timeout: 8000 }
    );
    assert.equal(await page.locator('.jump-latest').count(), 0, 'auto-scroll must stay pinned without user scrolling');

    // Q&A section in the notes panel: demo question (turn 3, Đối tác) + answer (turn 4, Bạn),
    // detected from the transcript without needing any AI provider.
    await page.waitForFunction(
      () => Boolean(document.querySelector('[data-testid="qa-item"][data-status="answered"]')?.textContent?.includes('We expect to have the report on January 8th')),
      null,
      { timeout: 10000 }
    );
    assert.equal(await page.locator('[data-testid="qa-section"]').count(), 1, 'Q&A section should appear in notes');
    const qaText = await page.locator('[data-testid="qa-section"]').innerText();
    assert.ok(/hỏi & đáp/i.test(qaText), qaText);
    assert.ok(qaText.includes('When can your team deliver the security test report?'), qaText);
    assert.ok(qaText.includes('Khi nào đội của bạn có thể gửi báo cáo kiểm thử bảo mật?'), qaText);
    assert.ok(qaText.includes('Đối tác'), qaText);
    assert.ok(qaText.includes('We expect to have the report on January 8th'), qaText);
    assert.ok(qaText.includes('Bạn'), qaText);
    assert.ok(
      (await page.locator('[data-testid="qa-item"][data-status="answered"]').count()) >= 1,
      'the demo answer should be attached to the question'
    );
    await page.click('.btn-suggest');
    await page.waitForSelector('.summary-card', { timeout: 8000 });
    const summary = await page.locator('.summary-card p').textContent();
    assert.ok(summary.includes('Hai bên đã thống nhất mốc báo cáo kiểm thử bảo mật'));
    assert.equal(await page.locator('.sim-chip').count(), 1);
    assert.equal(await page.locator('.sugg-card').count(), 4);
    const kinds = await page.locator('.sugg-card').evaluateAll((els) => els.map((e) => e.getAttribute('data-kind')));
    assert.deepEqual(kinds, ['answer', 'ask', 'risk', 'follow_up']);
    assert.equal(await page.locator('.sugg-card[data-priority="high"]').count(), 2);
    assert.ok((await page.locator('.notes-panel .note-banner.is-soft').textContent()).includes('ghi chú mô phỏng'));
    assert.equal(await page.locator('.action-item').count(), 2);
    assert.equal(await page.locator('.note-section[data-tone="amber"] .note-list li').count(), 2);
    await page.screenshot({ path: path.join(SHOTS, '04-demo-analysis.png') });
  });

  await step('copy button copies the suggested sentence to the clipboard', async () => {
    const card = page.locator('.sugg-card[data-kind="answer"]');
    const say = await card.locator('.say-text').textContent();
    assert.ok(say.includes("We don't support VND refunds yet"));
    await card.locator('.copy-btn').click();
    await page.waitForFunction(() => document.querySelector('.sugg-card[data-kind="answer"] .copy-btn')?.textContent?.includes('Đã chép'));
    const clip = await app.evaluate(({ clipboard }) => clipboard.readText());
    assert.equal(clip, say);
  });

  await step('demo completes all 12 turns, returns to idle and auto-saves', async () => {
    // Start listening for the completion toast before the demo ends so its auto-dismiss timing can't race us.
    const toastAppeared = page
      .waitForFunction(
        () => [...document.querySelectorAll('.toast-message')].some((e) => e.textContent?.includes('Kịch bản demo đã kết thúc')),
        null,
        { timeout: 30000 }
      )
      .then(() => true)
      .catch(() => false);
    await page.waitForFunction(
      () => !document.querySelector('.live-badge') && document.querySelectorAll('.turn-card').length >= 12,
      null,
      { timeout: 30000 }
    );
    await page.waitForSelector('.btn-start', { timeout: 3000 });
    assert.equal(await page.locator('.turn-card').count(), 12);
    // Let ResizeObserver/auto-scroll settle for a frame before asserting the pinned state.
    await page.waitForFunction(
      () => {
        const el = document.querySelector('.transcript-scroll');
        return Boolean(el && el.scrollTop + el.clientHeight >= el.scrollHeight - 6);
      },
      null,
      { timeout: 2500 }
    );
    const scroll = await page.evaluate(() => {
      const el = document.querySelector('.transcript-scroll');
      return { top: el.scrollTop, sh: el.scrollHeight, ch: el.clientHeight };
    });
    assert.ok(scroll.sh > scroll.ch, '12 translated turns should overflow the transcript viewport');
    assert.ok(scroll.top + scroll.ch >= scroll.sh - 6, `transcript should stay pinned to the newest turn: ${JSON.stringify(scroll)}`);
    const last = await page.locator('.turn-card').last().innerText();
    assert.ok(last.includes('Vâng, tôi sẽ xác nhận phạm vi giai đoạn hai'));
    assert.ok(last.includes("Yes, I'll confirm the phase-two scope"));
    assert.ok(await toastAppeared, 'demo-finished toast should have appeared');

    // A deliberate wheel scroll-up pauses auto-follow and reveals the jump button; clicking it
    // (or scrolling back to the bottom) resumes following the newest turn.
    const box = await page.locator('.transcript-scroll').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -900);
    await page.waitForSelector('.jump-latest', { timeout: 3000 });
    await page.locator('.jump-latest').click();
    await page.waitForFunction(
      () => {
        const el = document.querySelector('.transcript-scroll');
        return Boolean(el && el.scrollHeight - el.scrollTop - el.clientHeight <= 2) && !document.querySelector('.jump-latest');
      },
      null,
      { timeout: 3000 }
    );
    const saved = await waitForMeetingFile(userData1, (s) => s.turns?.length === 12 && s.analysis, 7000);
    assert.ok(saved, 'demo meeting should be auto-saved');
    assert.equal(saved.isDemo, true);
    assert.equal(saved.title, 'Demo: Triển khai thanh toán Q1 — Northwind');
  });

  await step('final report replaces live notes with the closing summary (simulated)', async () => {
    await page.click('.btn-final');
    await page.waitForSelector('.final-ribbon', { timeout: 8000 });
    const summary = await page.locator('.summary-card p').textContent();
    assert.ok(summary.includes('Hai bên đã thống nhất kế hoạch ra mắt tính năng thanh toán mới'));
    assert.ok((await page.locator('.note-section[data-tone="emerald"]').textContent()).includes('Thí điểm với 10% người dùng'));
    assert.equal(await page.locator('.action-item').count(), 5);
    const saved = await waitForMeetingFile(userData1, (s) => s.analysis?.summary?.includes('thống nhất kế hoạch ra mắt'));
    assert.ok(saved, 'final analysis should be persisted');
  });

  let dialogStubbed = false;
  await step('history drawer lists the saved meeting; export writes Markdown; open restores it', async () => {
    const exportPath = path.join(userData1, 'export-demo.md');
    dialogStubbed = await app.evaluate(
      ({ dialog }, filePath) => {
        try {
          dialog.showSaveDialog = async () => ({ canceled: false, filePath });
          return true;
        } catch {
          return false;
        }
      },
      exportPath
    );
    await page.click('button[title="Lịch sử cuộc họp"]');
    await page.waitForSelector('.history-item', { timeout: 5000 });
    assert.equal(await page.locator('.history-item').count(), 1);
    const itemText = await page.locator('.history-item').innerText();
    assert.ok(itemText.includes('Demo: Triển khai thanh toán Q1'));
    assert.ok(itemText.includes('12 lượt'));
    assert.ok(itemText.includes('Demo'));
    await page.screenshot({ path: path.join(SHOTS, '05-history.png') });

    if (dialogStubbed) {
      await page.locator('.history-item .btn', { hasText: 'Xuất .md' }).click();
      const started = Date.now();
      while (!fs.existsSync(exportPath) && Date.now() - started < 5000) await page.waitForTimeout(100);
      assert.ok(fs.existsSync(exportPath), 'markdown export file should exist');
      const md = fs.readFileSync(exportPath, 'utf8');
      assert.ok(md.startsWith('# Demo: Triển khai thanh toán Q1 — Northwind'));
      assert.ok(md.includes('## Việc cần làm'));
      assert.ok(md.includes('| Gửi báo cáo kiểm thử bảo mật | Bạn | 08/01 |'));
      assert.ok(md.includes('### Theo dõi · Gửi email tóm tắt cho Northwind _(Ưu tiên cao)_'));
      assert.ok(md.includes('> **Có thể nói:** Thank you, Alex.'));
      assert.ok(md.includes('## Hỏi & đáp'));
      assert.ok(md.includes('- **Hỏi — Đối tác:** Tuyệt. Khi nào đội của bạn có thể gửi báo cáo kiểm thử bảo mật?'));
      assert.ok(md.includes('  - **Đáp — Bạn:** We expect to have the report on January 8th, one week before the review.'));
      assert.ok(md.includes('## Biên bản hội thoại'));
      assert.ok(md.includes('- **Gốc (EN):** Thanks for joining, An.'));
      assert.ok(md.includes('**[00:00] Đối tác**'));
    } else {
      console.log('        (dialog stub unavailable; export covered by unit tests)');
    }

    await page.locator('.history-item .btn', { hasText: /^Mở$/ }).click();
    await page.waitForSelector('.drawer', { state: 'detached', timeout: 4000 });
    assert.equal(await page.locator('.turn-card').count(), 12);
    assert.equal(await page.locator('.title-input').inputValue(), 'Demo: Triển khai thanh toán Q1 — Northwind');
    assert.ok((await page.locator('.summary-card p').textContent()).includes('thống nhất kế hoạch ra mắt'));
    assert.ok((await page.locator('.live-badge').count()) === 0);
  });

  await step('"Mới" starts an empty meeting without losing the saved one', async () => {
    await page.click('button[title^="Cuộc họp mới"]');
    await page.waitForSelector('.hero', { timeout: 4000 });
    assert.equal(await page.locator('.turn-card').count(), 0);
    assert.equal(await page.locator('.title-input').inputValue(), '');
    assert.equal(await page.locator('.summary-card').count(), 0);
    assert.equal(meetingFiles(userData1).length, 1, 'saved meeting must remain in history');
  });

  await step('settings: realtime providers, AI presets, validation and saved preferences', async () => {
    await page.click('button[title="Cài đặt"]');
    await page.waitForSelector('.settings-modal', { timeout: 4000 });
    // Modal opens on the realtime tab with three provider choices.
    assert.equal(await page.locator('.settings-tab.is-active').getAttribute('data-tab'), 'realtime');
    assert.equal(await page.locator('.settings-tabs .settings-tab').count(), 4);
    const rtHeadings = await page.locator('.settings-body .form-section-head h3').allTextContents();
    assert.ok(rtHeadings[0].includes('Nhà cung cấp phiên dịch realtime'), JSON.stringify(rtHeadings));
    assert.equal(await page.locator('.provider-card[data-provider="soniox"]').getAttribute('aria-checked'), 'true');
    assert.equal(await page.locator('.provider-card[data-provider="openai-stt"]').count(), 1);
    assert.equal(await page.locator('.provider-card[data-provider="local"]').count(), 1);
    assert.equal(await page.inputValue('#soniox-region'), 'us');
    assert.ok((await page.locator('.key-chip.is-missing').first().textContent()).includes('Chưa cấu hình'));
    assert.equal(await page.locator('#anthropic-base-url').count(), 0, 'AI settings live on their own tab');

    // AI tab: provider presets, custom Anthropic auth mode, OpenAI-compatible presets.
    await page.locator('.settings-tab[data-tab="ai"]').click();
    await page.waitForSelector('[data-provider-panel="anthropic"]', { timeout: 2000 });
    assert.equal(await page.locator('.provider-card[data-provider="anthropic"]').getAttribute('aria-checked'), 'true');
    assert.equal(await page.inputValue('#anthropic-base-url'), 'https://api.anthropic.com');
    assert.equal(await page.inputValue('#anthropic-model'), 'claude-opus-5-6');
    assert.equal(await page.locator('#anthropic-auth-mode').count(), 0, 'auth mode select only for custom Anthropic endpoints');
    await page.fill('#anthropic-base-url', 'http://localhost:4000');
    await page.waitForSelector('#anthropic-auth-mode', { timeout: 2000 });
    await page.selectOption('#anthropic-auth-mode', 'bearer');
    await page.locator('[data-provider-panel="anthropic"] .preset-chip', { hasText: 'Anthropic (chính thức)' }).click();
    assert.equal(await page.inputValue('#anthropic-base-url'), 'https://api.anthropic.com');
    assert.equal(await page.locator('#anthropic-auth-mode').count(), 0);

    await page.locator('.provider-card[data-provider="openai"]').click();
    await page.waitForSelector('[data-provider-panel="openai"]', { timeout: 2000 });
    await page.locator('[data-provider-panel="openai"] .preset-chip', { hasText: 'Ollama (local)' }).click();
    assert.equal(await page.inputValue('#openai-base-url'), 'http://localhost:11434/v1');
    // Qwen (DashScope) cloud presets: international + China endpoints, auto-fill a Qwen model.
    await page.locator('[data-provider-panel="openai"] .preset-chip', { hasText: 'Qwen (DashScope quốc tế)' }).click();
    assert.equal(await page.inputValue('#openai-base-url'), 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1');
    assert.equal(await page.inputValue('#openai-model'), 'qwen-plus');
    await page.locator('[data-provider-panel="openai"] .preset-chip', { hasText: 'Qwen (DashScope Trung Quốc)' }).click();
    assert.equal(await page.inputValue('#openai-base-url'), 'https://dashscope.aliyuncs.com/compatible-mode/v1');
    assert.equal(await page.inputValue('#openai-model'), 'qwen-plus');
    await page.locator('[data-provider-panel="openai"] .preset-chip', { hasText: 'OpenRouter' }).click();
    assert.equal(await page.inputValue('#openai-base-url'), 'https://openrouter.ai/api/v1');
    await page.locator('[data-provider-panel="openai"] .preset-chip', { hasText: /^OpenAI$/ }).click();
    assert.equal(await page.inputValue('#openai-base-url'), 'https://api.openai.com/v1');
    await page.fill('#openai-model', 'my-custom-model');
    await page.locator('[data-provider-panel="openai"] .preset-chip', { hasText: 'OpenRouter' }).click();
    assert.equal(await page.inputValue('#openai-model'), 'my-custom-model', 'preset must not overwrite a typed model');
    await page.locator('[data-provider-panel="openai"] .preset-chip', { hasText: /^OpenAI$/ }).click();

    // Meeting tab: context and endpoint sensitivity.
    await page.locator('.settings-tab[data-tab="meeting"]').click();
    await page.waitForSelector('[data-active-tab="meeting"] #user-name', { timeout: 2000 });
    await page.fill('#user-name', 'An');
    await page.fill('#user-role', 'Product Manager');
    await page.fill('#counterpart-name', 'Alex — Northwind');
    await page.fill('#context-text', 'Họp thống nhất tiến độ ra mắt thanh toán Q1.');
    await page.fill('#glossary-text', 'Northwind\ncheckout\nhoàn tiền VND');
    await page.locator('[data-active-tab="meeting"] .option-card', { hasText: 'Nhanh' }).click();

    // System audio source: whole system by default, optional single-application capture with validation.
    assert.equal(await page.locator('[data-testid="system-audio-section"]').count(), 1);
    assert.equal(await page.locator('[data-audio-source="all"]').getAttribute('aria-checked'), 'true');
    await page.locator('[data-audio-source="app"]').click();
    await page.waitForSelector('#system-audio-app', { timeout: 2500 });
    assert.equal(await page.inputValue('#system-audio-app'), '');
    await page.locator('.modal-foot .btn-primary').click();
    await page.waitForFunction(
      () => document.querySelector('.settings-modal .inline-error')?.textContent.includes('Chưa chọn ứng dụng cần thu'),
      null,
      { timeout: 2500 }
    );
    assert.equal(await page.locator('.settings-tab.is-active').getAttribute('data-tab'), 'meeting');
    await page.locator('[data-audio-source="all"]').click();
    assert.equal(await page.locator('[data-audio-source="all"]').getAttribute('aria-checked'), 'true');

    // Validation: an OpenAI-compatible config needs a model.
    await page.locator('.settings-tab[data-tab="ai"]').click();
    await page.fill('#openai-model', '');
    await page.locator('.modal-foot .btn-primary').click();
    await page.waitForFunction(
      () => document.querySelector('.settings-modal .inline-error')?.textContent.includes('Chưa nhập tên model cho OpenAI-compatible'),
      null,
      { timeout: 2500 }
    );
    assert.equal(await page.locator('.settings-modal').count(), 1, 'modal stays open on validation error');
    assert.equal(await page.locator('.settings-tab.is-active').getAttribute('data-tab'), 'ai');
    await page.fill('#openai-model', 'my-custom-model');
    await page.screenshot({ path: path.join(SHOTS, '06-settings-ai.png') });

    // Analysis tab: notes + suggestions language offers English, Vietnamese and bilingual (EN + VI).
    await page.locator('.settings-tab[data-tab="analysis"]').click();
    await page.waitForSelector('#note-language', { timeout: 2000 });
    const noteLanguageOptions = await page.locator('#note-language option').evaluateAll((els) => els.map((e) => e.value));
    assert.deepEqual(noteLanguageOptions, ['en', 'vi', 'both']);
    const suggestionLanguageOptions = await page.locator('#suggestion-language option').evaluateAll((els) => els.map((e) => e.value));
    assert.deepEqual(suggestionLanguageOptions, ['en', 'vi', 'both']);
    const sayThisLanguageOptions = await page.locator('#say-this-language option').evaluateAll((els) => els.map((e) => e.value));
    assert.deepEqual(sayThisLanguageOptions, ['en', 'vi', 'both']);
    assert.equal(await page.inputValue('#note-language'), 'vi');
    assert.equal(await page.inputValue('#suggestion-language'), 'vi');
    assert.equal(await page.inputValue('#say-this-language'), 'vi');
    // Three independent selectors + quick language presets.
    assert.equal(await page.locator('[data-testid="lang-preset-vi"]').count(), 1);
    await page.selectOption('#note-language', 'vi');
    await page.selectOption('#suggestion-language', 'en');
    await page.selectOption('#say-this-language', 'both');
    assert.equal(await page.inputValue('#note-language'), 'vi');
    assert.equal(await page.inputValue('#suggestion-language'), 'en');
    assert.equal(await page.inputValue('#say-this-language'), 'both');
    await page.click('[data-testid="lang-preset-both"]');
    assert.equal(await page.inputValue('#note-language'), 'both');
    assert.equal(await page.inputValue('#suggestion-language'), 'both');
    assert.equal(await page.inputValue('#say-this-language'), 'both');
    await page.locator('.modal-foot .btn-primary').click();
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 4000 });

    const prefs = JSON.parse(fs.readFileSync(path.join(userData1, 'settings.json'), 'utf8')).prefs;
    assert.equal(prefs.noteLanguage, 'both');
    assert.equal(prefs.suggestionLanguage, 'both');
    assert.equal(prefs.sayThisLanguage, 'both');
    assert.equal(prefs.userName, 'An');
    assert.equal(prefs.userRole, 'Product Manager');
    assert.equal(prefs.counterpartName, 'Alex — Northwind');
    assert.equal(prefs.glossaryText, 'Northwind\ncheckout\nhoàn tiền VND');
    assert.equal(prefs.endpointMode, 'fast');
    assert.equal(prefs.aiProvider, 'openai');
    assert.equal(prefs.openaiBaseUrl, 'https://api.openai.com/v1');
    assert.equal(prefs.openaiModel, 'my-custom-model');
    assert.equal(prefs.realtimeProvider, 'soniox');
    const successToasts = await page.locator('.toast.is-success .toast-message').allTextContents();
    assert.ok(successToasts.some((t) => t.includes('Đã lưu cài đặt')), JSON.stringify(successToasts));

    // Reopen: tabs persist values and switching providers keeps each family's settings.
    await page.click('button[title="Cài đặt"]');
    await page.waitForSelector('.settings-modal', { timeout: 4000 });
    assert.equal(await page.locator('.settings-tab.is-active').getAttribute('data-tab'), 'realtime');
    await page.locator('.settings-tab[data-tab="ai"]').click();
    assert.equal(await page.locator('.provider-card[data-provider="openai"]').getAttribute('aria-checked'), 'true');
    assert.equal(await page.inputValue('#openai-base-url'), 'https://api.openai.com/v1');
    assert.equal(await page.inputValue('#openai-model'), 'my-custom-model');
    await page.locator('.provider-card[data-provider="anthropic"]').click();
    assert.equal(await page.inputValue('#anthropic-base-url'), 'https://api.anthropic.com');
    assert.equal(await page.inputValue('#anthropic-model'), 'claude-opus-5-6');
    await page.locator('.provider-card[data-provider="openai"]').click();
    await page.locator('.settings-tab[data-tab="meeting"]').click();
    assert.equal(await page.inputValue('#user-name'), 'An');
    assert.equal(await page.locator('[data-active-tab="meeting"] .option-card.is-selected', { hasText: 'Nhanh' }).count(), 1);
    await page.locator('.settings-tab[data-tab="analysis"]').click();
    await page.waitForSelector('#note-language', { timeout: 2000 });
    assert.equal(await page.inputValue('#note-language'), 'both');
    assert.equal(await page.inputValue('#suggestion-language'), 'both');
    assert.equal(await page.inputValue('#say-this-language'), 'both');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 3000 });
  });

  await step('connection test surfaces invalid Soniox, OpenAI-compatible and Anthropic keys', async () => {
    await page.click('button[title="Cài đặt"]');
    await page.waitForSelector('.settings-modal', { timeout: 4000 });
    // Realtime tab → Soniox test (Soniox translates internally, so there is no translator result).
    await page.fill('#soniox-key', 'bad-soniox-key-123');
    await page.click('[data-testid="realtime-test-btn"]');
    await page.waitForFunction(
      () => document.querySelector('[data-testid="realtime-test-result"]')?.textContent.includes('Khóa Soniox không hợp lệ'),
      null,
      { timeout: 25000 }
    );
    assert.ok((await page.locator('[data-testid="realtime-test-result"]').getAttribute('class')).includes('is-err'));
    assert.equal(await page.locator('[data-testid="translator-test-result"]').count(), 0);

    // AI tab → OpenAI-compatible bad key, then official Anthropic bad key.
    await page.locator('.settings-tab[data-tab="ai"]').click();
    await page.waitForSelector('[data-provider-panel="openai"]', { timeout: 2000 });
    await page.fill('#openai-key', 'bad-openai-key-123');
    await page.click('[data-testid="ai-test-btn"]');
    await page.waitForFunction(
      () => document.querySelector('[data-testid="ai-test-result"]')?.textContent.includes('HTTP 401'),
      null,
      { timeout: 25000 }
    );
    assert.ok((await page.locator('[data-testid="ai-test-result"]').getAttribute('class')).includes('is-err'));

    await page.locator('.provider-card[data-provider="anthropic"]').click();
    await page.fill('#anthropic-key', 'bad-anthropic-key-123');
    await page.click('[data-testid="ai-test-btn"]');
    await page.waitForFunction(
      () => document.querySelector('[data-testid="ai-test-result"]')?.textContent.includes('Khóa Claude API không hợp lệ'),
      null,
      { timeout: 25000 }
    );
    assert.ok((await page.locator('[data-testid="ai-test-result"]').getAttribute('class')).includes('is-err'));
    await page.screenshot({ path: path.join(SHOTS, '07-settings-test-errors.png') });

    // Save with OpenAI-compatible as the active AI provider and all three keys stored (encrypted).
    await page.locator('.provider-card[data-provider="openai"]').click();
    await page.locator('.modal-foot .btn-primary').click();
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 4000 });
    const raw = JSON.parse(fs.readFileSync(path.join(userData1, 'settings.json'), 'utf8'));
    assert.equal(raw.prefs.aiProvider, 'openai');
    assert.ok(raw.secrets?.soniox?.enc === true, 'Soniox key should be encrypted with safeStorage');
    assert.ok(raw.secrets?.anthropic?.enc === true, 'Anthropic key should be encrypted with safeStorage');
    assert.ok(raw.secrets?.openai?.enc === true, 'OpenAI-compatible key should be encrypted with safeStorage');
    assert.ok(!JSON.stringify(raw).includes('bad-soniox-key-123'), 'plaintext key must not be stored');
    assert.ok(!JSON.stringify(raw).includes('bad-openai-key-123'), 'plaintext key must not be stored');
    assert.ok(!JSON.stringify(raw).includes('bad-anthropic-key-123'), 'plaintext key must not be stored');
  });

  await step('invalid stored Soniox key fails gracefully without entering live mode', async () => {
    const before = mockSoniox1.connections.length;
    await page.click('.btn-start');
    await page.waitForSelector('.alert-banner', { timeout: 8000 });
    const text = await page.locator('.alert-banner .alert-text').textContent();
    assert.ok(text.includes('Khóa Soniox không hợp lệ hoặc đã hết hạn'), text);
    assert.equal(await page.locator('.live-badge').count(), 0);
    assert.equal(await page.locator('.btn-start').count(), 1);
    assert.equal(mockSoniox1.connections.length, before, 'rejected socket must not produce a connection');
    await page.click('.alert-banner .icon-btn');
  });

  await step('no renderer errors during phase 1', async () => {
    assert.deepEqual(consoleErrors, []);
  });

  await app.close();
}
await mockSoniox1.close();

// ============================================================================
// Phase 2 — live dual-channel capture + real Claude SDK code path (mocked HTTP)
// ============================================================================
console.log('\nPhase 2: live capture with mock Soniox + mock Anthropic');
const userData2 = fs.mkdtempSync(path.join(os.tmpdir(), 'vnote-e2e-p2-'));
fs.writeFileSync(
  path.join(userData2, 'settings.json'),
  JSON.stringify({
    prefs: {
      userName: 'An',
      userRole: 'Product Manager',
      counterpartName: 'Alex — Northwind',
      contextText: 'Họp tiến độ ra mắt thanh toán Q1.',
      glossaryText: 'Northwind, checkout, hoàn tiền VND',
      analyzeIntervalSec: 10,
      autoAnalyze: true,
      endpointMode: 'balanced'
    }
  })
);
const mockAi = await startMockAnthropic();
const mockSoniox = await startMockSoniox();
{
  const { app, page, consoleErrors } = await launch(
    userData2,
    baseEnv(userData2, {
      VNOTE_SONIOX_WS_URL: mockSoniox.url,
      SONIOX_API_KEY: 'test-soniox-key',
      ANTHROPIC_BASE_URL: mockAi.url,
      ANTHROPIC_API_KEY: 'test-anthropic-key'
    })
  );

  await step('env keys are detected and the empty screen shows no missing-key warnings', async () => {
    assert.equal(await page.locator('.hero-callout').count(), 0);
    assert.equal(await page.locator('.notes-panel .note-banner').count(), 0);
    assert.equal(await page.locator('.empty-note').count(), 0);
    const pills = await page.locator('.status-pill').allTextContents();
    assert.ok(pills.every((p) => p.includes('sẵn sàng')));
  });

  await step('start opens two Soniox sessions (mic + system) and streams audio', async () => {
    await page.click('.btn-start');
    await page.waitForSelector('.live-badge.is-live', { timeout: 10000 });
    await page.waitForSelector('.turn-card', { timeout: 12000 });
    assert.ok((await page.locator('.live-badge.is-live').textContent()).includes('LIVE'));
    await page.waitForFunction(
      () => [...document.querySelectorAll('.turn-card .turn-translation')].some((e) => e.textContent.includes('Khi nào buổi đánh giá ra mắt?')),
      null,
      { timeout: 12000 }
    );
    await page.waitForFunction(() => document.querySelectorAll('.turn-card').length >= 4, null, { timeout: 15000 });
  });

  await step('turns are grouped correctly per channel, including late translation tail and two turns per channel', async () => {
    const turns = await page.locator('.turn-card').evaluateAll((els) =>
      els.map((e) => ({
        channel: e.getAttribute('data-channel'),
        speaker: e.querySelector('.speaker-chip')?.textContent.trim(),
        orig: e.querySelector('.turn-original')?.textContent.trim(),
        trans: e.querySelector('.turn-translation')?.textContent.trim()
      }))
    );
    assert.equal(turns.length, 4);
    const find = (orig) => turns.find((t) => t.orig === orig);
    assert.deepEqual(find('Cảm ơn Alex, chúng tôi đã xong'), {
      channel: 'mic',
      speaker: 'Bạn',
      orig: 'Cảm ơn Alex, chúng tôi đã xong',
      trans: 'Thank you Alex'
    });
    assert.deepEqual(find('When is the launch review'), {
      channel: 'system',
      speaker: 'Đối tác',
      orig: 'When is the launch review',
      trans: 'Khi nào buổi đánh giá ra mắt?'
    });
    assert.deepEqual(find('Hẹn gặp lại'), {
      channel: 'mic',
      speaker: 'Bạn',
      orig: 'Hẹn gặp lại',
      trans: 'See you next time'
    });
    assert.deepEqual(find('Our launch review is on January 15th.'), {
      channel: 'system',
      speaker: 'Đối tác',
      orig: 'Our launch review is on January 15th.',
      trans: 'Buổi đánh giá của chúng tôi diễn ra ngày 15 tháng 1.'
    });
    const scroll = await page.evaluate(() => {
      const el = document.querySelector('.transcript-scroll');
      return { top: el.scrollTop, sh: el.scrollHeight, ch: el.clientHeight };
    });
    assert.ok(scroll.top + scroll.ch >= scroll.sh - 5, `transcript should be pinned to bottom: ${JSON.stringify(scroll)}`);
    await page.screenshot({ path: path.join(SHOTS, '08-live-turns.png') });
  });

  await step('auto analysis calls Claude (mock) and renders real (non-simulated) notes + suggestions', async () => {
    await page.waitForSelector('.summary-card', { timeout: 16000 });
    const summary = await page.locator('.summary-card p').textContent();
    assert.ok(summary.includes('Phân tích trực tiếp #1 (mock Claude)'), summary);
    assert.equal(await page.locator('.sim-chip').count(), 0, 'real analysis must not be labelled simulated');
    assert.ok((await page.locator('.notes-foot').textContent()).includes('Claude Opus 5.6'));
    assert.equal(await page.locator('.sugg-card').count(), 2);
    assert.ok((await page.locator('.sugg-card[data-kind="answer"] .say-text').textContent()).includes("I'll confirm the VND refund scope"));
    const pending = await page.locator('.pending-badge').count();
    assert.equal(pending, 0, 'all 4 turns are analyzed');
    await page.screenshot({ path: path.join(SHOTS, '09-live-analysis.png') });
  });

  await step('Claude request carries the right model, effort, fallback, schema and transcript context', async () => {
    assert.ok(mockAi.state.requests.length >= 1);
    const req = mockAi.state.requests[0];
    assert.equal(req.body.model, 'claude-opus-5-6');
    assert.equal(req.body.fallbacks, 'default');
    assert.ok(String(req.headers['anthropic-beta'] || '').includes('server-side-fallback-2026-07-01'), JSON.stringify(req.headers['anthropic-beta']));
    assert.equal(req.body.output_config?.effort, 'low');
    assert.ok(req.body.output_config?.format, 'structured output format must be set');
    assert.ok(JSON.stringify(req.body.output_config.format).includes('json_schema'), JSON.stringify(req.body.output_config.format).slice(0, 300));
    assert.ok(req.body.system.includes('VNote'));
    assert.ok(req.body.system.includes('suggestions'));
    const userText = req.body.messages[0].content;
    assert.ok(userText.includes('An'));
    assert.ok(userText.includes('Product Manager'));
    assert.ok(userText.includes('Alex — Northwind'));
    assert.ok(userText.includes('Cảm ơn Alex, chúng tôi đã xong'));
    assert.ok(userText.includes('Khi nào buổi đánh giá ra mắt?'));
    assert.ok(userText.includes('chỉnh sửa trực tiếp'), 'live instruction expected');
  });

  await step('final report uses medium effort and the final-summary prompt', async () => {
    const before = mockAi.state.requests.length;
    await page.click('.btn-final');
    await page.waitForSelector('.final-ribbon', { timeout: 8000 });
    assert.ok((await page.locator('.summary-card p').textContent()).includes('BẢN TỔNG KẾT CUỐI (mock Claude)'));
    assert.ok((await page.locator('.note-section[data-tone="emerald"]').textContent()).includes('Thí điểm 10% người dùng'));
    assert.equal(mockAi.state.requests.length, before + 1);
    const req = mockAi.state.requests[before];
    assert.equal(req.body.output_config.effort, 'medium');
    const userText = req.body.messages[0].content;
    assert.ok(userText.includes('TỔNG KẾT CUỐI'));
    assert.ok(userText.includes('Cảm ơn Alex, chúng tôi đã xong'));
  });

  await step('schema_enforcement_failed is retried once and succeeds', async () => {
    const before = mockAi.state.requests.length;
    mockAi.state.mode = 'schema_once';
    await page.click('button[aria-label="Cập nhật ghi chú ngay"]');
    const started = Date.now();
    while (mockAi.state.requests.length < before + 2 && Date.now() - started < 8000) await page.waitForTimeout(80);
    assert.equal(mockAi.state.requests.length, before + 2, 'should issue two requests when the first fails schema enforcement');
    await page.waitForFunction(
      (n) => document.querySelector('.summary-card p')?.textContent.includes(`Phân tích trực tiếp #${n}`),
      before + 2,
      { timeout: 6000 }
    );
    assert.equal(await page.locator('.final-ribbon').count(), 0, 'live refresh is not the final report');
    assert.equal(await page.locator('.notes-panel .inline-error').count(), 0);
  });

  await step('refusal is surfaced clearly and keeps the previous notes', async () => {
    mockAi.state.mode = 'refusal';
    const previousSummary = await page.locator('.summary-card p').textContent();
    await page.click('button[aria-label="Cập nhật ghi chú ngay"]');
    await page.waitForFunction(
      () => document.querySelector('.notes-panel .inline-error')?.textContent.includes('Claude từ chối phân tích'),
      null,
      { timeout: 8000 }
    );
    assert.equal(await page.locator('.summary-card p').textContent(), previousSummary);
    const toast = await page.locator('.toast.is-error .toast-message').last().textContent();
    assert.ok(toast.includes('Claude từ chối phân tích'));
    mockAi.state.mode = 'ok';
    await page.screenshot({ path: path.join(SHOTS, '10-live-refusal.png') });
  });

  await step('stop finalizes both Soniox streams, keeps turns and auto-saves everything', async () => {
    await page.waitForTimeout(500);
    const savedBeforeStop = await waitForMeetingFile(userData2, (s) => s.analysis?.summary?.includes('Phân tích trực tiếp #'), 5000);
    assert.ok(savedBeforeStop, 'analysis should be persisted as soon as it lands');
    assert.equal(savedBeforeStop.turns.length, 4);

    await page.click('.btn-main');
    await page.waitForSelector('.live-badge', { state: 'detached', timeout: 8000 });
    await page.waitForSelector('.btn-start:not([disabled])', { timeout: 8000 });
    assert.equal(await page.locator('.live-badge').count(), 0);
    assert.equal(await page.locator('.turn-card').count(), 4);
    assert.equal(await page.locator('.panel-title').first().textContent(), 'Phiên dịch trực tiếp');

    // Allow the finalize handshake to flush.
    const started = Date.now();
    while (Date.now() - started < 4000 && mockSoniox.connections.some((c) => !c.endSignal || !c.closed)) {
      await page.waitForTimeout(100);
    }
    assert.equal(mockSoniox.connections.length, 2, 'expected one session per audio channel');
    for (const conn of mockSoniox.connections) {
      assert.equal(conn.auth, 'Bearer test-soniox-key');
      assert.equal(conn.config?.model, 'stt-rt-v6');
      assert.deepEqual(conn.config?.translation, { type: 'two_way', language_a: 'vi', language_b: 'en' });
      assert.deepEqual(conn.config?.language_hints, ['vi', 'en']);
      assert.equal(conn.config?.audio_format, 'pcm_s16le');
      assert.equal(conn.config?.sample_rate, 16000);
      assert.equal(conn.config?.num_channels, 1);
      assert.equal(conn.config?.enable_language_identification, true);
      assert.equal(conn.config?.enable_endpoint_detection, true);
      assert.equal(conn.config?.endpoint_latency_adjustment_level, 1);
      assert.equal(conn.config?.max_endpoint_delay_ms, 1000);
      assert.ok(conn.config?.context, 'meeting context should be sent');
      assert.deepEqual(conn.config.context.terms, ['Northwind', 'checkout', 'hoàn tiền VND']);
      assert.ok(conn.config.context.text.includes('Họp tiến độ ra mắt thanh toán Q1.'));
      assert.ok(conn.audioBytes > 32000, `expected > 1s of 16kHz PCM, got ${conn.audioBytes} bytes`);
      assert.equal(conn.endSignal, true, 'empty-string end-of-audio signal expected');
      assert.equal(conn.closed, true, 'socket should be closed after finalize');
    }

    const saved = await waitForMeetingFile(userData2, (s) => s.turns?.length === 4 && s.analysis?.summary?.includes('Phân tích trực tiếp #') && s.durationSec > 0);
    assert.ok(saved, 'stopped meeting should be persisted with duration');
    assert.equal(saved.isDemo, false);
    assert.equal(saved.brief.userName, 'An');
    assert.ok(saved.analysis.suggestions.length === 2);
    await page.screenshot({ path: path.join(SHOTS, '11-live-stopped.png') });
  });

  await step('no renderer errors during phase 2', async () => {
    assert.deepEqual(consoleErrors, []);
  });

  await app.close();
}
await mockSoniox.close();
await mockAi.close();

// ============================================================================
// Phase 3 — OpenAI-compatible endpoint (mock Chat Completions)
// ============================================================================
console.log('\nPhase 3: OpenAI-compatible provider with mock Chat Completions');
const mockOpenAi = await startMockOpenAi('test-openai-key');
const userData3 = fs.mkdtempSync(path.join(os.tmpdir(), 'vnote-e2e-p3-'));
fs.writeFileSync(
  path.join(userData3, 'settings.json'),
  JSON.stringify({
    prefs: {
      userName: 'An',
      userRole: 'Product Manager',
      counterpartName: 'Alex — Northwind',
      contextText: 'Họp tiến độ ra mắt thanh toán Q1.',
      glossaryText: 'Northwind, checkout, hoàn tiền VND',
      autoAnalyze: false,
      analyzeIntervalSec: 60,
      aiProvider: 'openai',
      openaiBaseUrl: `${mockOpenAi.url}/v1`,
      openaiModel: 'mock-gpt',
      openaiJsonMode: 'auto'
    }
  })
);
{
  const { app, page, consoleErrors } = await launch(
    userData3,
    baseEnv(userData3, { OPENAI_API_KEY: 'test-openai-key', VNOTE_DEMO_SPEED: '0.18' })
  );

  await step('OpenAI-compatible config is considered ready and shows no AI-config warnings', async () => {
    // Soniox is not configured in this phase, so the hero callout only mentions Soniox (never AI config).
    const callout = await page.locator('.hero-callout').allTextContents();
    assert.ok(callout.every((t) => t.includes('Soniox')), JSON.stringify(callout));
    assert.equal(await page.locator('.notes-panel .note-banner').count(), 0);
    assert.equal(await page.locator('.empty-note').count(), 0);
  });

  await step('demo analysis runs through OpenAI-compatible chat.completions with JSON Schema', async () => {
    await page.click('.btn-demo');
    await page.waitForFunction(() => document.querySelectorAll('.turn-card').length >= 4, null, { timeout: 12000 });
    await page.click('.btn-suggest');
    await page.waitForSelector('.summary-card', { timeout: 8000 });
    const summary = await page.locator('.summary-card p').textContent();
    assert.ok(summary.includes('Phân tích trực tiếp #1 (mock OpenAI)'), summary);
    assert.equal(await page.locator('.sim-chip').count(), 0, 'real OpenAI-compatible analysis must not be marked simulated');
    assert.ok((await page.locator('.notes-foot').textContent()).includes('mock-gpt'));
    assert.equal(await page.locator('.sugg-card').count(), 2);
    assert.equal(mockOpenAi.state.requests.length, 1);
    const req = mockOpenAi.state.requests[0];
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/chat/completions');
    assert.equal(req.headers.authorization, 'Bearer test-openai-key');
    assert.equal(req.body.model, 'mock-gpt');
    assert.deepEqual(req.body.messages.map((m) => m.role), ['system', 'user']);
    const userText = req.body.messages[1].content;
    assert.ok(userText.includes('Thanks for joining, An.'));
    assert.ok(userText.includes('Bạn'));
    assert.ok(userText.includes('Đối tác'));
    assert.ok(!userText.includes('ĐỊNH DẠNG ĐẦU RA BẮT BUỘC'), 'JSON Schema mode should not need the plain-text JSON contract');
    assert.equal(req.body.response_format.type, 'json_schema');
    assert.equal(req.body.response_format.json_schema.name, 'meeting_analysis');
    assert.equal(req.body.response_format.json_schema.strict, true);
    assert.equal(req.body.temperature, undefined);
    assert.equal(req.body.max_tokens, undefined);
    assert.equal(req.body.max_completion_tokens, undefined);
  });

  await step('auto mode steps down from rejected JSON Schema to JSON Object and still renders real notes', async () => {
    mockOpenAi.state.mode = 'reject_json_schema';
    const before = mockOpenAi.state.requests.length;
    await page.click('button[aria-label="Cập nhật ghi chú ngay"]');
    const started = Date.now();
    while (mockOpenAi.state.requests.length < before + 2 && Date.now() - started < 8000) await page.waitForTimeout(80);
    assert.equal(mockOpenAi.state.requests.length, before + 2, 'schema rejection + json_object retry expected');
    const first = mockOpenAi.state.requests[before];
    const second = mockOpenAi.state.requests[before + 1];
    assert.equal(first.body.response_format.type, 'json_schema');
    assert.deepEqual(second.body.response_format, { type: 'json_object' });
    assert.ok(second.body.messages[1].content.includes('ĐỊNH DẠNG ĐẦU RA BẮT BUỘC'));
    await page.waitForFunction(
      (n) => document.querySelector('.summary-card p')?.textContent.includes(`Phân tích trực tiếp #${n} (mock OpenAI)`),
      before + 1,
      { timeout: 8000 }
    );
    assert.equal(await page.locator('.notes-panel .inline-error').count(), 0);
    assert.equal(await page.locator('.sim-chip').count(), 0);
    mockOpenAi.state.mode = 'ok';
    await page.screenshot({ path: path.join(SHOTS, '12-openai-analysis.png') });
  });

  await step('bilingual output (EN + VI) sends the bilingual schema and renders both languages', async () => {
    await page.click('button[title="Cài đặt"]');
    await page.waitForSelector('.settings-modal', { timeout: 4000 });
    await page.locator('.settings-tab[data-tab="analysis"]').click();
    await page.waitForSelector('#note-language', { timeout: 2000 });
    await page.selectOption('#note-language', 'both');
    await page.selectOption('#suggestion-language', 'both');
    await page.selectOption('#say-this-language', 'both');
    await page.locator('.modal-foot .btn-primary').click();
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 4000 });

    const before = mockOpenAi.state.requests.length;
    await page.click('button[aria-label="Cập nhật ghi chú ngay"]');
    await page.waitForSelector('.sugg-vi', { timeout: 8000 });
    const req = mockOpenAi.state.requests[before];
    assert.equal(req.body.response_format.type, 'json_schema');
    assert.ok(req.body.response_format.json_schema.schema.properties.summaryVi, 'bilingual schema must include summaryVi');
    assert.ok(req.body.response_format.json_schema.schema.required.includes('summaryVi'));
    assert.ok(
      req.body.response_format.json_schema.schema.properties.suggestions.items.properties.titleVi,
      'bilingual schema must include suggestions[].titleVi'
    );
    assert.ok(req.body.messages[0].content.includes('Song ngữ English + Tiếng Việt'), 'system prompt must request bilingual output');
    assert.ok(req.body.messages[1].content.includes('titleVi'), 'user prompt must mention *Vi fields');

    await page.waitForFunction(
      () => document.querySelector('.summary-card .note-vi')?.textContent.startsWith('[VI] '),
      null,
      { timeout: 5000 }
    );
    const viTitle = await page.locator('.sugg-card .sugg-vi').first().textContent();
    assert.ok(viTitle.startsWith('[VI] '), viTitle);
    assert.equal(await page.locator('[data-testid="say-vi"]').count(), 1);
    const viSay = await page.locator('[data-testid="say-vi"] .say-text').textContent();
    assert.ok(viSay.startsWith('[VI] '), viSay);
    const noteVi = await page.locator('.notes-content .note-vi').first().textContent();
    assert.ok(noteVi.startsWith('[VI] '), noteVi);

    // Each "Có thể nói" has its own copy button for EN and VI.
    await page.locator('[data-testid="say-vi"] .copy-btn').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="say-vi"] .copy-btn')?.textContent.includes('Đã chép'),
      null,
      { timeout: 2500 }
    );
    const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
    assert.ok(copied.startsWith('[VI] '), copied);
    await page.screenshot({ path: path.join(SHOTS, '12b-bilingual.png') });
  });

  await step('select text in summary/suggestions to translate or ask AI', async () => {
    const selectIn = async (selector, substring) => {
      const ok = await page.evaluate(
        ({ selector, substring }) => {
          const root = document.querySelector(selector);
          if (!root) return false;
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          let node = walker.nextNode();
          while (node) {
            const idx = (node.textContent || '').indexOf(substring);
            if (idx >= 0) {
              const range = document.createRange();
              range.setStart(node, idx);
              range.setEnd(node, idx + substring.length);
              const sel = window.getSelection();
              sel.removeAllRanges();
              sel.addRange(range);
              root.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
              return true;
            }
            node = walker.nextNode();
          }
          return false;
        },
        { selector, substring }
      );
      assert.ok(ok, `could not select "${substring}" in ${selector}`);
    };

    // --- Translate text selected in the summary panel ---
    const translateBefore = mockOpenAi.state.requests.length;
    await selectIn('.summary-card p', 'Phân tích trực tiếp');
    await page.waitForSelector('[data-testid="selection-menu"]', { timeout: 2500 });
    const menuText = await page.locator('[data-testid="selection-menu"]').innerText();
    assert.ok(menuText.includes('Dịch') && menuText.includes('Hỏi AI'), menuText);
    await page.click('[data-testid="selection-translate"]');
    await page.waitForSelector('[data-testid="selection-popover"][data-mode="translate"]', { timeout: 2000 });
    await page.waitForSelector('[data-testid="selection-result"]', { timeout: 6000 });
    const translated = await page.locator('[data-testid="selection-result"]').innerText();
    assert.ok(translated.includes('[DỊCH THỬ] Phân tích trực tiếp'), translated);
    const translateReq = mockOpenAi.state.requests[translateBefore];
    assert.equal(translateReq.body.response_format, undefined, 'plain text answer must not request a JSON schema');
    assert.ok(translateReq.body.messages[0].content.includes('VNote Selection Translate'));
    assert.ok(translateReq.body.messages[1].content.includes('Phân tích trực tiếp'));
    assert.ok(translateReq.body.messages[1].content.includes('"""'));
    await page.click('[data-testid="selection-copy"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="selection-copy"]')?.textContent.includes('Đã chép'));
    const clip = await app.evaluate(({ clipboard }) => clipboard.readText());
    assert.ok(clip.includes('[DỊCH THỬ] Phân tích trực tiếp'), clip);
    await page.click('[data-testid="selection-close"]');
    await page.waitForSelector('[data-testid="selection-popover"]', { state: 'detached', timeout: 2000 });

    // --- Ask AI about text selected in a suggestion card ---
    const askBefore = mockOpenAi.state.requests.length;
    const titleText = (await page.locator('.sugg-card .sugg-title').first().innerText()).trim();
    const snippet = titleText.slice(0, 12);
    await selectIn('.sugg-card .sugg-title', snippet);
    await page.waitForSelector('[data-testid="selection-menu"]', { timeout: 2500 });
    await page.click('[data-testid="selection-ask"]');
    await page.waitForSelector('[data-testid="selection-popover"][data-mode="ask"]', { timeout: 2000 });
    assert.ok((await page.locator('[data-testid="selection-chip"]').count()) >= 3, 'quick question chips expected');
    await page.fill('#selection-question', 'Đoạn này có rủi ro gì?');
    await page.click('[data-testid="selection-send"]');
    await page.waitForSelector('[data-testid="selection-result"]', { timeout: 6000 });
    const answer = await page.locator('[data-testid="selection-result"]').innerText();
    assert.ok(answer.startsWith('[HỎI ĐÁP THỬ]'), answer);
    const askReq = mockOpenAi.state.requests[askBefore];
    assert.ok(askReq.body.messages[0].content.includes('VNote Selection Ask'));
    const askUser = askReq.body.messages[1].content;
    assert.ok(askUser.includes('Đoạn này có rủi ro gì?'), askUser);
    assert.ok(askUser.includes(snippet), askUser);
    assert.ok(askUser.includes('Tiêu đề:'), 'meeting title context expected in the ask prompt');
    assert.ok(askUser.includes('Gợi ý AI (suggestions)'), 'selection source expected in the ask prompt');
    await page.screenshot({ path: path.join(SHOTS, '12c-selection-ask.png') });

    // Quick prompt chip asks immediately without typing a question.
    const chipBefore = mockOpenAi.state.requests.length;
    await page.locator('[data-testid="selection-chip"]').first().click();
    const chipStarted = Date.now();
    while (mockOpenAi.state.requests.length < chipBefore + 1 && Date.now() - chipStarted < 5000) {
      await page.waitForTimeout(60);
    }
    assert.ok(mockOpenAi.state.requests.length >= chipBefore + 1, 'quick prompt should call the AI');
    assert.ok(
      mockOpenAi.state.requests[chipBefore].body.messages[1].content.includes('Giải thích đoạn này ngắn gọn.'),
      'quick prompt question should reach the AI'
    );
    // Escape closes the popover.
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-testid="selection-popover"]', { state: 'detached', timeout: 2000 });
  });

  await step('per-section output languages: Vietnamese notes/explanation + bilingual Có thể nói', async () => {
    await page.click('button[title="Cài đặt"]');
    await page.waitForSelector('.settings-modal', { timeout: 4000 });
    await page.locator('.settings-tab[data-tab="analysis"]').click();
    await page.waitForSelector('#say-this-language', { timeout: 2000 });
    await page.click('[data-testid="lang-preset-vi"]');
    assert.equal(await page.inputValue('#note-language'), 'vi');
    assert.equal(await page.inputValue('#suggestion-language'), 'vi');
    assert.equal(await page.inputValue('#say-this-language'), 'both');
    await page.locator('.modal-foot .btn-primary').click();
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 4000 });
    const saved = JSON.parse(fs.readFileSync(path.join(userData3, 'settings.json'), 'utf8')).prefs;
    assert.equal(saved.noteLanguage, 'vi');
    assert.equal(saved.suggestionLanguage, 'vi');
    assert.equal(saved.sayThisLanguage, 'both');

    const before = mockOpenAi.state.requests.length;
    await page.click('button[aria-label="Cập nhật ghi chú ngay"]');
    await page.waitForFunction(
      () =>
        document.querySelectorAll('.notes-content .note-vi').length === 0 &&
        document.querySelectorAll('.sugg-card .sugg-vi').length === 0 &&
        document.querySelectorAll('[data-testid="say-vi"]').length >= 1,
      null,
      { timeout: 8000 }
    );
    const req = mockOpenAi.state.requests[before];
    const schema = req.body.response_format.json_schema.schema;
    assert.equal(req.body.response_format.type, 'json_schema');
    assert.equal(schema.properties.summaryVi, undefined, 'summaryVi must not be in the schema when notes are Vietnamese');
    assert.equal(schema.properties.openQuestionsVi, undefined);
    assert.equal(schema.properties.suggestions.items.properties.titleVi, undefined, 'titleVi must not be in the schema when explanation is Vietnamese');
    assert.equal(schema.properties.suggestions.items.properties.detailVi, undefined);
    assert.ok(schema.properties.suggestions.items.properties.sayThisVi, 'sayThisVi must be required for sayThis = both');
    assert.ok(
      schema.properties.suggestions.items.required.includes('sayThisVi'),
      'sayThisVi must be a required suggestion key'
    );
    assert.ok(!schema.required.includes('summaryVi'), 'summaryVi must not be required when notes are Vietnamese');
    const sys = req.body.messages[0].content;
    assert.ok(sys.includes('Ghi chú cuộc họp (summary, keyPoints, decisions, actionItems, openQuestions): tiếng Việt'), 'notes language rule');
    assert.ok(sys.includes('Gợi ý — tiêu đề & giải thích (suggestions[].title, suggestions[].detail): tiếng Việt'), 'explanation language rule');
    assert.ok(sys.includes('Gợi ý — câu "Có thể nói" (suggestions[].sayThis): Song ngữ English + Tiếng Việt'), 'sayThis language rule');
    const say = await page.locator('[data-testid="say-vi"] .say-text').innerText();
    assert.ok(say.startsWith('[VI] '), say);
    const sayEn = await page.locator('.sugg-card .say-lang[data-lang="en"] .say-text').first().innerText();
    assert.ok(!sayEn.startsWith('[VI] '), `sayThis primary should stay English: ${sayEn}`);
    await page.screenshot({ path: path.join(SHOTS, '12d-per-section-languages.png') });
  });

  await step('settings: model list, ModelPicker, connection test and provider state for OpenAI-compatible', async () => {
    await page.click('button[title="Cài đặt"]');
    await page.waitForSelector('.settings-modal', { timeout: 4000 });
    await page.locator('.settings-tab[data-tab="ai"]').click();
    await page.waitForSelector('[data-provider-panel="openai"]', { timeout: 2000 });
    assert.equal(await page.locator('.provider-card[data-provider="openai"]').getAttribute('aria-checked'), 'true');
    assert.equal(await page.inputValue('#openai-base-url'), `${mockOpenAi.url}/v1`);
    assert.equal(await page.inputValue('#openai-model'), 'mock-gpt');
    const chips = await page.locator('.key-chip').allTextContents();
    assert.ok(chips.some((c) => c.includes('OPENAI_API_KEY')), JSON.stringify(chips));
    const requestsBefore = mockOpenAi.state.requests.length;
    await page.locator('[data-provider-panel="openai"] .btn-fetch-models').click();
    await page.waitForSelector('.model-picker-popover .model-option', { timeout: 6000 });
    assert.ok((await page.locator('.model-picker-popover .model-picker-head').textContent()).includes('2 model'));
    const optionTexts = await page.locator('.model-picker-popover .model-option .model-option-text').allTextContents();
    assert.deepEqual(optionTexts, ['mock-gpt', 'mock-gpt-mini']);
    // Esc closes only the model popover, not the settings modal.
    await page.locator('#openai-model').click();
    await page.keyboard.press('Escape');
    await page.waitForSelector('.model-picker-popover', { state: 'detached', timeout: 2000 });
    assert.equal(await page.locator('.settings-modal').count(), 1);
    await page.click('[data-testid="ai-test-btn"]');
    await page.waitForSelector('[data-testid="ai-test-result"].is-ok', { timeout: 10000 });
    assert.ok((await page.locator('[data-testid="ai-test-result"]').textContent()).includes('Kết nối OpenAI-compatible thành công'));
    const newRequests = mockOpenAi.state.requests.slice(requestsBefore);
    assert.equal(newRequests[0].method, 'GET');
    assert.equal(newRequests[0].url, '/v1/models');
    assert.equal(newRequests[0].headers.authorization, 'Bearer test-openai-key');
    await page.screenshot({ path: path.join(SHOTS, '13-settings-ai-openai-live.png') });

    // Switching providers keeps each family's settings.
    await page.locator('.provider-card[data-provider="anthropic"]').click();
    assert.equal(await page.inputValue('#anthropic-base-url'), 'https://api.anthropic.com');
    assert.equal(await page.inputValue('#anthropic-model'), 'claude-opus-5-6');
    await page.locator('.provider-card[data-provider="openai"]').click();
    assert.equal(await page.inputValue('#openai-base-url'), `${mockOpenAi.url}/v1`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 3000 });
  });

  await step('no renderer errors during phase 3', async () => {
    assert.deepEqual(consoleErrors, []);
  });

  await app.close();
}
await mockOpenAi.close();

// ============================================================================
// Phase 4 — Anthropic-compatible custom endpoint (mock Messages gateway)
// ============================================================================
console.log('\nPhase 4: Anthropic-compatible custom endpoint with mock Messages gateway');
const mockGateway = await startMockAnthropic();
mockGateway.state.rejectStructured = true;
const userData4 = fs.mkdtempSync(path.join(os.tmpdir(), 'vnote-e2e-p4-'));
fs.writeFileSync(
  path.join(userData4, 'settings.json'),
  JSON.stringify({
    prefs: {
      userName: 'An',
      userRole: 'Product Manager',
      counterpartName: 'Alex — Northwind',
      contextText: 'Họp tiến độ ra mắt thanh toán Q1.',
      glossaryText: 'Northwind, checkout, hoàn tiền VND',
      autoAnalyze: false,
      analyzeIntervalSec: 60,
      aiProvider: 'anthropic',
      anthropicBaseUrl: mockGateway.url,
      anthropicModel: 'gateway-claude',
      anthropicJsonMode: 'auto',
      anthropicAuthMode: 'x-api-key'
    }
  })
);
{
  const { app, page, consoleErrors } = await launch(
    userData4,
    baseEnv(userData4, { ANTHROPIC_API_KEY: 'gateway-key', VNOTE_DEMO_SPEED: '0.18' })
  );

  await step('custom Anthropic-compatible config runs without native-only params and falls back to plain JSON', async () => {
    const callout = await page.locator('.hero-callout').allTextContents();
    assert.ok(callout.every((t) => t.includes('Soniox')), JSON.stringify(callout));
    assert.equal(await page.locator('.notes-panel .note-banner').count(), 0);
    assert.equal(await page.locator('.empty-note').count(), 0);
    await page.click('.btn-demo');
    await page.waitForFunction(() => document.querySelectorAll('.turn-card').length >= 4, null, { timeout: 12000 });
    await page.click('.btn-suggest');
    await page.waitForSelector('.summary-card', { timeout: 8000 });
    const summary = await page.locator('.summary-card p').textContent();
    assert.ok(summary.includes('Phân tích trực tiếp #2 (mock Claude)'), summary);
    assert.equal(await page.locator('.sim-chip').count(), 0);
    assert.ok((await page.locator('.notes-foot').textContent()).includes('gateway-claude'));
    assert.equal(await page.locator('.sugg-card').count(), 2);
    assert.equal(await page.locator('.notes-panel .inline-error').count(), 0);

    assert.equal(mockGateway.state.requests.length, 2);
    const [structured, plain] = mockGateway.state.requests;
    assert.equal(structured.method, 'POST');
    assert.equal(structured.url, '/v1/messages');
    assert.equal(structured.headers['x-api-key'], 'gateway-key');
    assert.equal(structured.headers.authorization, undefined);
    assert.ok(!String(structured.headers['anthropic-beta'] || '').includes('server-side-fallback'));
    assert.equal(structured.body.model, 'gateway-claude');
    assert.equal(structured.body.fallbacks, undefined);
    assert.ok(structured.body.output_config?.format, 'structured attempt expected first');
    assert.equal(structured.body.output_config.effort, undefined);

    assert.equal(plain.body.output_config, undefined, 'gateway rejected output_config, so the retry must omit it');
    assert.equal(plain.body.model, 'gateway-claude');
    assert.equal(plain.body.fallbacks, undefined);
    assert.equal(plain.headers['x-api-key'], 'gateway-key');
    assert.ok(!String(plain.headers['anthropic-beta'] || '').includes('server-side-fallback'));
    assert.ok(plain.body.messages[0].content.includes('ĐỊNH DẠNG ĐẦU RA BẮT BUỘC'));
    await page.screenshot({ path: path.join(SHOTS, '14-anthropic-custom-analysis.png') });
  });

  await step('settings: custom Anthropic base URL, auth mode, model list and connection test', async () => {
    await page.click('button[title="Cài đặt"]');
    await page.waitForSelector('.settings-modal', { timeout: 4000 });
    await page.locator('.settings-tab[data-tab="ai"]').click();
    await page.waitForSelector('[data-provider-panel="anthropic"]', { timeout: 2000 });
    assert.equal(await page.locator('.provider-card[data-provider="anthropic"]').getAttribute('aria-checked'), 'true');
    assert.equal(await page.inputValue('#anthropic-base-url'), mockGateway.url);
    assert.equal(await page.inputValue('#anthropic-model'), 'gateway-claude');
    assert.equal(await page.inputValue('#anthropic-auth-mode'), 'x-api-key');
    const chips = await page.locator('.key-chip').allTextContents();
    assert.ok(chips.some((c) => c.includes('ANTHROPIC_API_KEY')), JSON.stringify(chips));

    const before = mockGateway.state.requests.length;
    await page.locator('[data-provider-panel="anthropic"] .btn-fetch-models').click();
    await page.waitForSelector('.model-picker-popover .model-option', { timeout: 6000 });
    assert.ok((await page.locator('.model-picker-popover .model-picker-head').textContent()).includes('2 model'));
    const optionTexts = await page.locator('.model-picker-popover .model-option .model-option-text').allTextContents();
    assert.deepEqual(optionTexts, ['claude-opus-5-6', 'gateway-claude']);
    await page.locator('#anthropic-model').click();
    await page.keyboard.press('Escape');
    await page.waitForSelector('.model-picker-popover', { state: 'detached', timeout: 2000 });
    assert.equal(await page.locator('.settings-modal').count(), 1);

    await page.click('[data-testid="ai-test-btn"]');
    await page.waitForSelector('[data-testid="ai-test-result"].is-ok', { timeout: 10000 });
    assert.ok((await page.locator('[data-testid="ai-test-result"]').textContent()).includes('Kết nối Anthropic-compatible thành công'));
    const listReq = mockGateway.state.requests.slice(before)[0];
    assert.equal(listReq.method, 'GET');
    assert.equal(listReq.url, '/v1/models');
    assert.equal(listReq.headers['x-api-key'], 'gateway-key');
    await page.screenshot({ path: path.join(SHOTS, '15-settings-anthropic-custom.png') });

    await page.keyboard.press('Escape');
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 3000 });
  });

  await step('no renderer errors during phase 4', async () => {
    assert.deepEqual(consoleErrors, []);
  });

  await app.close();
}
await mockGateway.close();

// ============================================================================
// Phase 5 — OpenAI-compatible STT + Cloud translator (OpenAI & Anthropic) + ModelPicker 144 models
// ============================================================================
console.log('\nPhase 5: OpenAI-compatible STT + cloud translator + ModelPicker 144 models');
const mockStt = await startMockOpenAiStt();
const mockCloudOpenAi = await startMockTranslator({
  protocol: 'openai',
  expectedKey: 'test-translator-key',
  modelCount: 144,
  prefix: 'BẢN DỊCH',
  label: 'cloud-openai'
});
const mockCloudAnthropic = await startMockTranslator({
  protocol: 'anthropic',
  expectedKey: 'test-anthropic-translator-key',
  modelCount: 2,
  prefix: 'CLAUDE DỊCH',
  label: 'cloud-anthropic'
});
const userData5 = fs.mkdtempSync(path.join(os.tmpdir(), 'vnote-e2e-p5-'));
{
  const { app, page, consoleErrors } = await launch(userData5, baseEnv(userData5));

  await step('settings: configure OpenAI-compatible STT + cloud translator and exercise the 144-model picker', async () => {
    await page.click('button[title="Cài đặt"]');
    await page.waitForSelector('.settings-modal', { timeout: 4000 });
    assert.equal(await page.locator('.settings-tab.is-active').getAttribute('data-tab'), 'realtime');

    await page.locator('.provider-card[data-provider="openai-stt"]').click();
    await page.waitForSelector('[data-panel="openai-stt"]', { timeout: 2000 });
    await page.locator('[data-panel="openai-stt"] .option-card[data-profile="openai-compatible"]').click();
    await page.fill('#openai-stt-base-url', mockStt.baseUrl);
    // Deprecation warning for gpt-4o-transcribe.
    await page.fill('#openai-stt-model', 'gpt-4o-transcribe');
    assert.ok((await page.locator('[data-panel="openai-stt"] .vram-warning').textContent()).includes('deprecated'));
    await page.fill('#openai-stt-model', 'Systran/faster-whisper-large-v3');

    // Translator (shared, independent from ASR): local by default → switch to Cloud / OpenAI-compatible.
    await page.waitForSelector('[data-panel="translator"]', { timeout: 2000 });
    await page.locator('[data-panel="translator"] [data-source="cloud"]').click();
    await page.waitForSelector('[data-translator-panel="cloud"]', { timeout: 2000 });
    // Qwen (DashScope) cloud translator presets fill the endpoint + dedicated translation model (qwen-mt-plus).
    await page.locator('[data-translator-panel="cloud"] .preset-chip', { hasText: 'Qwen (DashScope quốc tế)' }).click();
    assert.equal(await page.inputValue('#translator-cloud-base-url'), 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1');
    assert.equal(await page.inputValue('#translator-cloud-model'), 'qwen-mt-plus');
    assert.ok((await page.locator('[data-translator-panel="cloud"]').innerText()).includes('qwen-mt-plus / qwen-mt-turbo'));
    await page.locator('[data-translator-panel="cloud"] .preset-chip', { hasText: 'Qwen (DashScope Trung Quốc)' }).click();
    assert.equal(await page.inputValue('#translator-cloud-base-url'), 'https://dashscope.aliyuncs.com/compatible-mode/v1');
    assert.equal(await page.inputValue('#translator-cloud-model'), 'qwen-mt-plus');
    await page.fill('#translator-cloud-base-url', mockCloudOpenAi.baseUrl);
    await page.fill('#translator-cloud-key', 'test-translator-key');

    // 144-model picker: fetch, wheel-scroll the portal list, keyboard-select the last model.
    await page.locator('[data-translator-panel="cloud"] .btn-fetch-models').click();
    await page.waitForSelector('.model-picker-popover .model-option', { timeout: 6000 });
    assert.equal(await page.locator('.model-picker-popover .model-option').count(), 144);
    assert.ok((await page.locator('.model-picker-popover .model-picker-head').textContent()).includes('144 model'));
    const scrollMetrics = await page.locator('.model-picker-popover .model-picker-list').evaluate((el) => ({
      sh: el.scrollHeight,
      ch: el.clientHeight,
      overflowY: getComputedStyle(el).overflowY
    }));
    assert.ok(scrollMetrics.sh > scrollMetrics.ch + 500, `picker list should be scrollable: ${JSON.stringify(scrollMetrics)}`);
    assert.ok(scrollMetrics.overflowY === 'auto' || scrollMetrics.overflowY === 'scroll');
    await page.locator('.model-picker-popover .model-picker-list').hover();
    await page.mouse.wheel(0, 3000);
    await page.waitForFunction(
      () => (document.querySelector('.model-picker-popover .model-picker-list')?.scrollTop ?? 0) > 0,
      null,
      { timeout: 2000 }
    );
    // Move the pointer away so scrolling does not hover a different option and change the active one.
    await page.mouse.move(8, 8);
    await page.locator('#translator-cloud-model').press('End');
    await page.waitForFunction(
      () => {
        const list = document.querySelector('.model-picker-popover .model-picker-list');
        return Boolean(list && list.scrollTop + list.clientHeight >= list.scrollHeight - 4);
      },
      null,
      { timeout: 2000 }
    );
    await page.keyboard.press('Enter');
    await page.waitForSelector('.model-picker-popover', { state: 'detached', timeout: 2000 });
    assert.equal(await page.inputValue('#translator-cloud-model'), 'model-144');
    assert.equal(await page.locator('.settings-modal').count(), 1);

    // Filtering inside the picker.
    await page.locator('[data-translator-panel="cloud"] .model-picker-toggle').click();
    await page.waitForSelector('.model-picker-popover .model-option', { timeout: 2000 });
    await page.fill('#translator-cloud-model', 'model-14');
    await page.waitForFunction(
      () => document.querySelectorAll('.model-picker-popover .model-option').length === 5,
      null,
      { timeout: 2000 }
    );
    assert.ok((await page.locator('.model-picker-popover .model-picker-head').textContent()).includes('5/144 model'));
    await page.fill('#translator-cloud-model', 'mock-translator');
    await page.waitForSelector('.model-picker-popover .model-picker-empty', { timeout: 2000 });
    assert.ok((await page.locator('.model-picker-popover .model-picker-empty').textContent()).includes('Không tìm thấy model'));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.model-picker-popover', { state: 'detached', timeout: 2000 });
    assert.equal(await page.locator('.settings-modal').count(), 1, 'Esc in the picker must not close settings');
    assert.equal(await page.inputValue('#translator-cloud-model'), 'mock-translator');

    // VRAM estimate treats cloud ASR + cloud translator as 0 GB.
    assert.ok((await page.locator('[data-testid="vram-summary"]').textContent()).includes('Cloud (0 GB)'));
    assert.equal(await page.locator('[data-testid="vram-warning"]').count(), 0);
    await page.screenshot({ path: path.join(SHOTS, '16-settings-openai-stt.png') });
    await page.locator('.modal-foot .btn-primary').click();
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 4000 });

    const raw = JSON.parse(fs.readFileSync(path.join(userData5, 'settings.json'), 'utf8'));
    assert.equal(raw.prefs.realtimeProvider, 'openai-stt');
    assert.equal(raw.prefs.openaiSttProfile, 'openai-compatible');
    assert.equal(raw.prefs.openaiSttBaseUrl, mockStt.baseUrl);
    assert.equal(raw.prefs.openaiSttModel, 'Systran/faster-whisper-large-v3');
    assert.equal(raw.prefs.translatorSource, 'cloud');
    assert.equal(raw.prefs.translatorCloudProtocol, 'openai');
    assert.equal(raw.prefs.translatorCloudBaseUrl, mockCloudOpenAi.baseUrl);
    assert.equal(raw.prefs.translatorCloudModel, 'mock-translator');
    assert.ok(raw.secrets?.translatorCloud?.enc === true, 'translator cloud key should be encrypted');
    assert.ok(!JSON.stringify(raw).includes('test-translator-key'), 'plaintext translator key must not be stored');
    assert.equal(raw.secrets?.soniox, undefined);
  });

  await step('live: OpenAI-compatible STT streams audio and the cloud (OpenAI-compatible) translator produces turns', async () => {
    await page.click('.btn-start');
    await page.waitForSelector('.live-badge.is-live', { timeout: 12000 });
    await page.waitForFunction(
      () => [...document.querySelectorAll('.turn-card')].some((c) => c.textContent.includes('BẢN DỊCH » Cảm ơn Alex, chúng tôi đã xong.')),
      null,
      { timeout: 15000 }
    );
    await page.waitForFunction(
      () => [...document.querySelectorAll('.turn-card')].some((c) => c.textContent.includes('BẢN DỊCH » When is the launch review?')),
      null,
      { timeout: 15000 }
    );
    const turns = await page.locator('.turn-card').evaluateAll((els) =>
      els.map((e) => ({
        channel: e.getAttribute('data-channel'),
        speaker: e.querySelector('.speaker-chip')?.textContent.trim(),
        orig: e.querySelector('.turn-original')?.textContent.trim(),
        trans: e.querySelector('.turn-translation')?.textContent.trim()
      }))
    );
    const micTurn = turns.find((t) => t.orig === 'Cảm ơn Alex, chúng tôi đã xong.');
    assert.deepEqual(micTurn, {
      channel: 'mic',
      speaker: 'Bạn',
      orig: 'Cảm ơn Alex, chúng tôi đã xong.',
      trans: 'BẢN DỊCH » Cảm ơn Alex, chúng tôi đã xong.'
    });
    const sysTurn = turns.find((t) => t.orig === 'When is the launch review?');
    assert.deepEqual(sysTurn, {
      channel: 'system',
      speaker: 'Đối tác',
      orig: 'When is the launch review?',
      trans: 'BẢN DỊCH » When is the launch review?'
    });

    assert.equal(mockStt.state.connections.length, 2, 'one STT connection per audio channel');
    for (const conn of mockStt.state.connections) {
      assert.ok(conn.url.includes('intent=transcription'), conn.url);
      assert.ok(conn.url.includes('model=Systran%2Ffaster-whisper-large-v3'), conn.url);
      assert.equal(conn.headers.authorization, undefined, 'compatible STT profile without key must not send auth');
      assert.ok(conn.audioBytes > 3000, `expected resampled audio, got ${conn.audioBytes}`);
      const update = conn.messages.find((m) => m.type === 'session.update');
      assert.deepEqual(update.session, { input_audio_transcription: { model: 'Systran/faster-whisper-large-v3' } });
      assert.ok(conn.messages.some((m) => m.type === 'input_audio_buffer.append'));
      assert.ok(!conn.messages.some((m) => m.type === 'input_audio_buffer.commit'), 'compatible profile must not send manual commits');
    }

    const tReqs = mockCloudOpenAi.state.requests.filter((r) => r.url === '/v1/chat/completions');
    assert.ok(tReqs.length >= 2, 'translator should be called for both channels');
    for (const r of tReqs) {
      assert.equal(r.method, 'POST');
      assert.equal(r.headers.authorization, 'Bearer test-translator-key');
      assert.equal(r.body.model, 'mock-translator');
      assert.equal(r.body.temperature, undefined, 'cloud translator must not send temperature');
      assert.equal(r.body.messages[0].role, 'system');
    }
    const translatedInputs = tReqs.map((r) => r.body.messages.at(-1).content).join('\n');
    assert.ok(translatedInputs.includes('Cảm ơn Alex, chúng tôi đã xong.'), translatedInputs);
    assert.ok(translatedInputs.includes('When is the launch review?'), translatedInputs);
    await page.screenshot({ path: path.join(SHOTS, '17-live-openai-stt.png') });

    await page.click('.btn-stop');
    await page.waitForSelector('.btn-start', { timeout: 8000 });
    assert.ok(await waitUntil(() => mockStt.state.connections.every((c) => c.closed)), 'STT sockets should close after stop');
  });

  await step('settings + live: switch the translator to Anthropic-compatible cloud without touching ASR config', async () => {
    await page.click('button[title="Cài đặt"]');
    await page.waitForSelector('.settings-modal', { timeout: 4000 });
    assert.equal(await page.locator('.settings-tab.is-active').getAttribute('data-tab'), 'realtime');
    await page.waitForSelector('[data-translator-panel="cloud"]', { timeout: 2000 });
    await page.locator('[data-translator-panel="cloud"] [data-protocol="anthropic"]').click();
    await page.fill('#translator-cloud-base-url', mockCloudAnthropic.baseUrl);
    await page.fill('#translator-cloud-key', 'test-anthropic-translator-key');
    await page.fill('#translator-cloud-model', 'claude-translator');
    await page.locator('.modal-foot .btn-primary').click();
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 4000 });

    const raw = JSON.parse(fs.readFileSync(path.join(userData5, 'settings.json'), 'utf8'));
    assert.equal(raw.prefs.translatorCloudProtocol, 'anthropic');
    assert.equal(raw.prefs.translatorCloudBaseUrl, mockCloudAnthropic.baseUrl);
    assert.equal(raw.prefs.translatorCloudModel, 'claude-translator');
    assert.equal(raw.prefs.openaiSttModel, 'Systran/faster-whisper-large-v3', 'ASR config must be unchanged');
    assert.equal(raw.prefs.openaiSttProfile, 'openai-compatible');

    const sttBefore = mockStt.state.connections.length;
    await page.click('.btn-start');
    await page.waitForSelector('.live-badge.is-live', { timeout: 12000 });
    await page.waitForFunction(
      () => [...document.querySelectorAll('.turn-card')].some((c) => c.textContent.includes('CLAUDE DỊCH » Cảm ơn Alex, chúng tôi đã xong.')),
      null,
      { timeout: 15000 }
    );
    await page.waitForFunction(
      () => [...document.querySelectorAll('.turn-card')].some((c) => c.textContent.includes('CLAUDE DỊCH » When is the launch review?')),
      null,
      { timeout: 15000 }
    );
    assert.equal(mockStt.state.connections.length, sttBefore + 2, 'same STT provider is used after switching translator');
    assert.ok(mockStt.state.connections.slice(sttBefore).every((c) => c.url.includes('model=Systran%2Ffaster-whisper-large-v3')));

    const aReqs = mockCloudAnthropic.state.requests.filter((r) => r.url === '/v1/messages');
    assert.ok(aReqs.length >= 2, 'Anthropic-compatible translator should be called');
    for (const r of aReqs) {
      assert.equal(r.method, 'POST');
      assert.equal(r.headers['x-api-key'], 'test-anthropic-translator-key');
      assert.equal(r.body.model, 'claude-translator');
      assert.equal(r.body.max_tokens, 1024);
      assert.equal(r.body.thinking, undefined);
      assert.equal(r.body.temperature, undefined);
      assert.equal(r.body.fallbacks, undefined);
      assert.equal(typeof r.body.system, 'string');
      assert.equal(r.body.messages[0].role, 'user');
    }
    assert.ok(mockCloudAnthropic.state.requests.every((r) => r.url !== '/v1/chat/completions'));
    await page.click('.btn-stop');
    await page.waitForSelector('.btn-start', { timeout: 8000 });
  });

  await step('no renderer errors during phase 5', async () => {
    assert.deepEqual(consoleErrors, []);
  });

  await app.close();
}
await mockStt.close();
await mockCloudOpenAi.close();
await mockCloudAnthropic.close();

// ============================================================================
// Phase 6 — Local ASR + local/cloud translator, guides, custom models, WSL distro, uninstall
// ============================================================================
console.log('\nPhase 6: local ASR + translator switch, guides, custom models, WSL distro and uninstall');
const mockEngine = await startMockLocalEngine({
  // Three system-channel turns with speaker ids from the engine: 1, 2, 1.
  system: [
    { text: 'The launch review is on January 15th.', language: 'en', speaker: 1 },
    { text: 'Please send the security report by Friday.', language: 'en', speaker: 2 },
    { text: 'Thanks everyone, talk soon.', language: 'en', speaker: 1 }
  ]
});
const mockLocalTranslator = await startMockTranslator({
  protocol: 'openai',
  expectedKey: null,
  modelCount: 2,
  prefix: 'LOCAL DỊCH',
  label: 'local-translator'
});
const mockCloudForLocal = await startMockTranslator({
  protocol: 'openai',
  expectedKey: 'local-cloud-key',
  modelCount: 2,
  prefix: 'CLOUD DỊCH',
  label: 'local-cloud'
});
const userData6 = fs.mkdtempSync(path.join(os.tmpdir(), 'vnote-e2e-p6-'));
const engineRoot6 = path.join(userData6, 'local-engine');
for (const rel of ['venv', 'engine-src', 'models/huggingface', 'llama/win', 'translator']) {
  fs.mkdirSync(path.join(engineRoot6, rel), { recursive: true });
}
fs.writeFileSync(path.join(engineRoot6, 'venv', 'marker.txt'), 'x');
fs.writeFileSync(path.join(engineRoot6, 'translator', 'model.gguf'), 'x');
fs.writeFileSync(path.join(engineRoot6, 'llama', 'win', 'llama-server.exe'), 'x');
fs.writeFileSync(
  path.join(engineRoot6, 'manifest.json'),
  JSON.stringify(
    {
      version: 1,
      windows: {
        asr: { backends: ['faster-whisper'], models: ['org/my-custom-ct2'], installedAt: 1 },
        translator: { modelLabel: 'preset / model.gguf', installedAt: 1 }
      },
      wsl: {}
    },
    null,
    2
  )
);
fs.writeFileSync(
  path.join(userData6, 'settings.json'),
  JSON.stringify({
    prefs: {
      userName: 'An',
      contextText: 'Họp tiến độ ra mắt thanh toán Q1.',
      glossaryText: 'Northwind, checkout',
      realtimeProvider: 'local',
      localRuntime: 'external',
      localEngineUrl: mockEngine.url,
      localAsrBackend: 'faster-whisper',
      localFasterWhisperModel: 'org/my-custom-ct2',
      localAsrDevice: 'cuda',
      translatorSource: 'local',
      translatorLocalBaseUrl: `${mockLocalTranslator.url}/v1`,
      translatorLocalModel: 'my-local-model',
      translatorPrompt: 'auto',
      partialTranslation: false
    }
  })
);
{
  const { app, page, consoleErrors } = await launch(userData6, baseEnv(userData6));
  const prefsFile = () => JSON.parse(fs.readFileSync(path.join(userData6, 'settings.json'), 'utf8'));
  const manifestFile = () => JSON.parse(fs.readFileSync(path.join(engineRoot6, 'manifest.json'), 'utf8'));

  await step('local provider: external engine + local translator stream turns; uninstall is disabled while live', async () => {
    await page.click('.btn-start');
    await page.waitForSelector('.live-badge.is-live', { timeout: 12000 });
    await page.waitForFunction(
      () => [...document.querySelectorAll('.turn-card')].some((c) => c.textContent.includes('LOCAL DỊCH » Xin chào, tôi đã xong.')),
      null,
      { timeout: 15000 }
    );
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('.turn-card')].some((c) =>
          c.textContent.includes('LOCAL DỊCH » The launch review is on January 15th.')
        ),
      null,
      { timeout: 15000 }
    );

    assert.equal(mockEngine.state.connections.length, 2, 'one engine session per audio channel');
    for (const conn of mockEngine.state.connections) {
      assert.ok(conn.config, 'engine config message expected');
      assert.equal(conn.config.type, 'config');
      assert.equal(conn.config.backend, 'faster-whisper');
      assert.equal(conn.config.model, 'org/my-custom-ct2');
      assert.equal(conn.config.device, 'cuda');
      assert.equal(conn.config.endpointMode, 'balanced');
      assert.deepEqual(conn.config.languageHints, ['vi', 'en']);
      assert.ok(conn.audioBytes > 3000, `expected PCM audio forwarded, got ${conn.audioBytes}`);
    }

    const localReqs = mockLocalTranslator.state.requests.filter((r) => r.url === '/v1/chat/completions');
    assert.ok(localReqs.length >= 2, 'local translator should be called for both channels');
    for (const r of localReqs) {
      assert.equal(r.body.model, 'my-local-model');
      assert.equal(r.body.temperature, 0, 'local translator sends temperature 0');
      assert.equal(r.headers.authorization, 'Bearer not-needed');
      assert.equal(r.body.messages[0].role, 'system');
    }
    const inputs = localReqs.map((r) => r.body.messages.at(-1).content).join('\n');
    assert.ok(inputs.includes('Xin chào, tôi đã xong.'), inputs);
    assert.ok(inputs.includes('The launch review is on January 15th.'), inputs);

    // Speaker diarization (engine speaker ids 1, 2, 1) + renaming a speaker.
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('.turn-card')].some((c) => c.textContent.includes('LOCAL DỊCH » Please send the security report by Friday.')) &&
        [...document.querySelectorAll('.turn-card')].some((c) => c.textContent.includes('LOCAL DỊCH » Thanks everyone, talk soon.')),
      null,
      { timeout: 15000 }
    );
    const speakerChips = () =>
      page.locator('.turn-card').evaluateAll((cards) =>
        cards.map((c) => ({
          text: c.querySelector('.turn-original')?.textContent?.trim() ?? '',
          speaker: c.querySelector('.speaker-chip')?.textContent?.trim() ?? '',
          editable: c.querySelector('.speaker-chip')?.tagName === 'BUTTON'
        }))
      );
    const chipFor = (chips, part) => chips.find((c) => c.text.includes(part));
    let chips = await speakerChips();
    assert.equal(chipFor(chips, 'The launch review is on January 15th.').speaker, 'Đối tác 1');
    assert.equal(chipFor(chips, 'The launch review is on January 15th.').editable, true);
    assert.equal(chipFor(chips, 'Please send the security report by Friday.').speaker, 'Đối tác 2');
    assert.equal(chipFor(chips, 'Thanks everyone, talk soon.').speaker, 'Đối tác 1');
    assert.equal(chipFor(chips, 'Xin chào, tôi đã xong.').speaker, 'Bạn');
    assert.equal(chipFor(chips, 'Xin chào, tôi đã xong.').editable, false, 'mic without a speaker id stays Bạn');

    // Rename speaker 1 → Yasin: every turn of that speaker updates, speaker 2 stays unchanged.
    await page
      .locator('.turn-card')
      .filter({ hasText: 'The launch review is on January 15th.' })
      .locator('.speaker-chip')
      .click();
    await page.waitForSelector('[data-testid="rename-speaker-dialog"]', { timeout: 2000 });
    assert.ok((await page.locator('[data-testid="rename-speaker-dialog"]').innerText()).includes('Đối tác 1'));
    await page.fill('#rename-speaker-input', 'Yasin');
    await page.click('[data-testid="rename-speaker-save"]');
    await page.waitForSelector('[data-testid="rename-speaker-dialog"]', { state: 'detached', timeout: 2000 });
    chips = await speakerChips();
    assert.equal(chipFor(chips, 'The launch review is on January 15th.').speaker, 'Yasin');
    assert.equal(chipFor(chips, 'Thanks everyone, talk soon.').speaker, 'Yasin', 'rename must propagate to all turns of that speaker');
    assert.equal(chipFor(chips, 'Please send the security report by Friday.').speaker, 'Đối tác 2', 'other speakers stay unchanged');
    // The mic turn is not affected by a system-channel rename.
    assert.equal(chipFor(chips, 'Xin chào, tôi đã xong.').speaker, 'Bạn');
    await page.screenshot({ path: path.join(SHOTS, '18-live-local.png') });

    // Live source toggles: turn the mic off while the session keeps running, then back on.
    const micConn = () => mockEngine.state.connections[0];
    const sysConn = () => mockEngine.state.connections[1];
    await page.click('.source-toggle[data-channel="mic"]');
    await page.waitForFunction(
      () => document.querySelector('.status-pill[data-channel="mic"] .pill-status')?.textContent === 'đã tắt',
      null,
      { timeout: 3000 }
    );
    assert.equal(
      await page.locator('.source-toggle[data-channel="mic"]').getAttribute('aria-pressed'),
      'false',
      'mic toggle should reflect the disabled state'
    );
    assert.ok(
      await waitUntil(() => micConn().json.some((m) => m.type === 'finalize')),
      'turning the mic off should finalize its current utterance'
    );
    await new Promise((r) => setTimeout(r, 300));
    const micBytesPaused = micConn().audioBytes;
    const sysBytesA = sysConn().audioBytes;
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(micConn().audioBytes, micBytesPaused, 'mic audio must stop while the mic is off');
    assert.ok(sysConn().audioBytes > sysBytesA, 'system audio must keep flowing while the mic is off');
    await page.click('.source-toggle[data-channel="mic"]');
    await page.waitForFunction(
      () => document.querySelector('.status-pill[data-channel="mic"] .pill-status')?.textContent === 'đang nghe',
      null,
      { timeout: 3000 }
    );
    await new Promise((r) => setTimeout(r, 400));
    assert.ok(micConn().audioBytes > micBytesPaused, 'mic audio must flow again after turning it back on');

    // Opening settings during a live session must keep uninstall disabled.
    await page.click('button[title="Cài đặt"]');
    await page.waitForSelector('.settings-modal', { timeout: 4000 });
    await page.waitForSelector('[data-panel="local"]', { timeout: 2000 });
    assert.equal(await page.locator('[data-panel="local"] .option-card[data-runtime="external"]').getAttribute('aria-checked'), 'true');
    assert.equal(await page.inputValue('#local-engine-url'), mockEngine.url);
    const uninstallBtn = page.locator('[data-testid="uninstall-asr-btn"]');
    await uninstallBtn.waitFor({ timeout: 6000 });
    assert.equal(await uninstallBtn.isDisabled(), true, 'uninstall must be disabled during a live session');
    await page.screenshot({ path: path.join(SHOTS, '19-settings-local.png') });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 3000 });

    // Pause: no audio is forwarded, the current utterance is flushed, and UI shows "tạm dừng".
    const totalAudio = () => mockEngine.state.connections.reduce((n, c) => n + c.audioBytes, 0);
    await page.click('[data-testid="pause-btn"]');
    await page.waitForSelector('[data-testid="paused-card"]', { timeout: 3000 });
    assert.equal(await page.locator('.status-pill[data-channel="mic"] .pill-status').textContent(), 'tạm dừng');
    assert.equal(await page.locator('.status-pill[data-channel="system"] .pill-status').textContent(), 'tạm dừng');
    assert.equal(await page.locator('[data-testid="pause-btn"]').textContent().then((t) => t.trim()), 'Tiếp tục');
    assert.ok(
      await waitUntil(() => mockEngine.state.connections.every((c) => c.json.some((m) => m.type === 'finalize'))),
      'each engine session should receive a finalize message when paused'
    );
    await new Promise((r) => setTimeout(r, 350));
    const pausedA = totalAudio();
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(totalAudio(), pausedA, 'no audio may be sent while paused');
    await page.screenshot({ path: path.join(SHOTS, '18b-paused.png') });

    await page.click('[data-testid="pause-btn"]');
    await page.waitForSelector('[data-testid="paused-card"]', { state: 'detached', timeout: 3000 });
    await page.waitForFunction(
      () => document.querySelector('.status-pill[data-channel="mic"] .pill-status')?.textContent === 'đang nghe',
      null,
      { timeout: 3000 }
    );
    await new Promise((r) => setTimeout(r, 400));
    assert.ok(totalAudio() > pausedA, 'audio must flow again after resuming');

    await page.click('.btn-stop');
    await page.waitForSelector('.btn-start', { timeout: 8000 });
    assert.ok(
      await waitUntil(() => mockEngine.state.connections.every((c) => c.stopped || c.closed)),
      'engine sessions should receive stop / close'
    );

    // The renamed speaker is persisted in the saved meeting and in the Markdown export.
    const savedMeeting = await waitForMeetingFile(
      userData6,
      (s) =>
        Array.isArray(s.turns) &&
        s.turns.some((t) => t.speaker === 'Yasin' && t.original?.includes('The launch review')) &&
        s.turns.some((t) => t.speaker === 'Yasin' && t.original?.includes('Thanks everyone')) &&
        s.turns.some((t) => t.speaker === 'Đối tác 2'),
      8000
    );
    assert.ok(savedMeeting, 'renamed speaker should be saved in the meeting snapshot');
    const exportPath = path.join(userData6, 'export-speakers.md');
    const stubbed = await app.evaluate(
      ({ dialog }, filePath) => {
        try {
          dialog.showSaveDialog = async () => ({ canceled: false, filePath });
          return true;
        } catch {
          return false;
        }
      },
      exportPath
    );
    if (stubbed) {
      await page.click('button[title="Xuất biên bản Markdown"]');
      assert.ok(await waitUntil(() => fs.existsSync(exportPath), 6000), 'Markdown export should be written');
      const md = fs.readFileSync(exportPath, 'utf8');
      assert.ok(/\*\*\[[^\]]+\] Yasin\*\*/.test(md), 'Markdown export should use the renamed speaker');
      assert.ok(/\*\*\[[^\]]+\] Đối tác 2\*\*/.test(md), 'Markdown export should keep the other speaker label');
    }
  });

  await step('local ASR + cloud translator: switching the translator keeps the same local ASR', async () => {
    await page.click('button[title="Cài đặt"]');
    await page.waitForSelector('.settings-modal', { timeout: 4000 });
    await page.waitForSelector('[data-panel="translator"]', { timeout: 2000 });
    await page.locator('[data-panel="translator"] [data-source="cloud"]').click();
    await page.waitForSelector('[data-translator-panel="cloud"]', { timeout: 2000 });
    await page.fill('#translator-cloud-base-url', `${mockCloudForLocal.url}/v1`);
    await page.fill('#translator-cloud-key', 'local-cloud-key');
    await page.fill('#translator-cloud-model', 'cloud-translator-model');
    await page.locator('.modal-foot .btn-primary').click();
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 4000 });

    const saved = prefsFile().prefs;
    assert.equal(saved.translatorSource, 'cloud');
    assert.equal(saved.translatorCloudModel, 'cloud-translator-model');
    assert.equal(saved.localRuntime, 'external');
    assert.equal(saved.localEngineUrl, mockEngine.url);
    assert.equal(saved.localFasterWhisperModel, 'org/my-custom-ct2');
    assert.equal(saved.localAsrBackend, 'faster-whisper');

    const engineBefore = mockEngine.state.connections.length;
    const localReqsBefore = mockLocalTranslator.state.requests.length;
    await page.click('.btn-start');
    await page.waitForSelector('.live-badge.is-live', { timeout: 12000 });
    await page.waitForFunction(
      () => [...document.querySelectorAll('.turn-card')].some((c) => c.textContent.includes('CLOUD DỊCH » Xin chào, tôi đã xong.')),
      null,
      { timeout: 15000 }
    );
    const newConns = mockEngine.state.connections.slice(engineBefore);
    assert.equal(newConns.length, 2, 'local ASR must still connect twice (mic + system)');
    assert.ok(newConns.every((c) => c.config.model === 'org/my-custom-ct2' && c.config.backend === 'faster-whisper'));
    const cloudReqs = mockCloudForLocal.state.requests.filter((r) => r.url === '/v1/chat/completions');
    assert.ok(cloudReqs.length >= 1, 'cloud translator should be called');
    assert.equal(cloudReqs[0].headers.authorization, 'Bearer local-cloud-key');
    assert.equal(cloudReqs[0].body.model, 'cloud-translator-model');
    assert.equal(mockLocalTranslator.state.requests.length, localReqsBefore, 'local translator must not be called while Cloud is selected');

    await page.click('.btn-stop');
    await page.waitForSelector('.btn-start', { timeout: 8000 });
  });

  await step('settings: custom models, install guides, WSL distro selector and uninstall flow', async () => {
    await page.click('button[title="Cài đặt"]');
    await page.waitForSelector('.settings-modal', { timeout: 4000 });
    await page.waitForSelector('[data-panel="local"]', { timeout: 2000 });
    // Uninstall is enabled again after the session stops (manifest reports a VNote-managed install).
    const uninstallAsr = page.locator('[data-testid="uninstall-asr-btn"]');
    await uninstallAsr.waitFor({ timeout: 6000 });
    assert.equal(await uninstallAsr.isDisabled(), false);

    // Custom ASR model: presets are suggestions; any checkpoint / HF id / path can be typed.
    await page.locator('[data-panel="local"] .option-card[data-backend="qwen3-asr"]').click();
    await page.locator('[data-panel="local"] .model-picker-toggle').first().click();
    await page.waitForSelector('.model-picker-popover .model-option', { timeout: 2000 });
    const qwenOptions = await page.locator('.model-picker-popover .model-option .model-option-text').allTextContents();
    assert.deepEqual(qwenOptions, ['Qwen/Qwen3-ASR-1.7B', 'Qwen/Qwen3-ASR-0.6B']);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.model-picker-popover', { state: 'detached', timeout: 2000 });
    await page.fill('#local-asr-model', 'someone/Qwen3-ASR-1.7B-finetune');
    await page.waitForSelector('.model-picker-popover .model-picker-empty', { timeout: 2000 });
    assert.ok((await page.locator('.model-picker-popover .model-picker-empty').textContent()).includes('Không tìm thấy model'));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.model-picker-popover', { state: 'detached', timeout: 2000 });
    assert.equal(await page.inputValue('#local-asr-model'), 'someone/Qwen3-ASR-1.7B-finetune');
    assert.equal(await page.locator('.settings-modal').count(), 1, 'Esc in the picker must not close settings');

    // Install guides: Windows + WSL commands for the custom model, with working copy button.
    await page.click('[data-testid="guide-asr-btn"]');
    await page.waitForSelector('.guide-modal', { timeout: 3000 });
    const guideText = await page.locator('.guide-modal').textContent();
    assert.ok(guideText.includes('install-windows.ps1'));
    assert.ok(guideText.includes('install-wsl.sh'));
    assert.ok(guideText.includes('-Backend qwen3-asr -Model "someone/Qwen3-ASR-1.7B-finetune"'));
    assert.ok(guideText.includes('--backend qwen3-asr --model "someone/Qwen3-ASR-1.7B-finetune"'));
    assert.ok(guideText.includes('uninstall-wsl.sh'));
    await page.locator('.guide-modal .guide-block .copy-btn').first().click();
    await page.waitForFunction(() => document.querySelector('.guide-modal .copy-btn.is-copied')?.textContent.includes('Đã chép'));
    const clip = await app.evaluate(({ clipboard }) => clipboard.readText());
    assert.ok(clip.includes('install-windows.ps1') && clip.includes('someone/Qwen3-ASR-1.7B-finetune'), clip);
    // Esc closes only the guide overlay, not the settings modal underneath.
    await page.keyboard.press('Escape');
    await page.waitForSelector('.guide-modal', { state: 'detached', timeout: 2000 });
    assert.equal(await page.locator('.settings-modal').count(), 1, 'Esc in the guide must not close settings');

    // WSL runtime: distro selector (or setup hint when no distro exists) + WSL install button state.
    await page.locator('[data-panel="local"] .option-card[data-runtime="wsl"]').click();
    let selectedDistro = null;
    const distroCount = await page.locator('[data-testid="wsl-distro-select"] option').count();
    if (distroCount > 0) {
      const values = await page
        .locator('[data-testid="wsl-distro-select"] option')
        .evaluateAll((els) => els.map((e) => e.value));
      assert.ok(values.includes('Ubuntu'), JSON.stringify(values));
      selectedDistro = values.includes('Ubuntu') ? 'Ubuntu' : values[0];
      await page.selectOption('[data-testid="wsl-distro-select"]', selectedDistro);
      assert.equal(await page.locator('[data-testid="install-asr-wsl"]').isDisabled(), false);
    } else {
      assert.equal(await page.locator('[data-testid="wsl-empty-hint"]').count(), 1);
      assert.ok((await page.locator('[data-testid="wsl-empty-hint"]').textContent()).includes('wsl --install -d Ubuntu'));
      assert.equal(await page.locator('[data-testid="install-asr-wsl"]').isDisabled(), true);
    }

    // Translator: local engine → custom server guide, then VNote-managed llama.cpp + custom GGUF source.
    await page.locator('[data-panel="translator"] [data-source="local"]').click();
    await page.waitForSelector('[data-translator-panel="local"]', { timeout: 2000 });
    await page.fill('#translator-local-base-url', 'http://127.0.0.1:9000/v1');
    await page.click('[data-testid="guide-translator-btn"]');
    await page.waitForSelector('.guide-modal', { timeout: 3000 });
    assert.ok((await page.locator('.guide-modal').textContent()).includes('OpenAI-compatible'));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.guide-modal', { state: 'detached', timeout: 2000 });
    assert.equal(await page.locator('.settings-modal').count(), 1);

    await page.locator('[data-translator-panel="local"] .preset-chip', { hasText: 'llama.cpp' }).click();
    assert.equal(await page.inputValue('#translator-local-base-url'), 'http://127.0.0.1:8081/v1');
    assert.equal(await page.inputValue('#translator-local-model'), 'translategemma');
    await page.waitForSelector('#gguf-source', { timeout: 2000 });
    assert.ok((await page.locator('.gguf-box').textContent()).includes('mradermacher/translategemma-12b-it-GGUF'));
    await page.selectOption('#gguf-source', 'url');
    await page.locator('#gguf-url').waitFor({ timeout: 2000 });
    await page.fill('#gguf-url', 'https://example.com/custom-translator.gguf');
    await page.click('[data-testid="guide-translator-btn"]');
    await page.waitForSelector('.guide-modal', { timeout: 3000 });
    const llamaGuide = await page.locator('.guide-modal').textContent();
    assert.ok(llamaGuide.includes('-GgufSource url -GgufUrl "https://example.com/custom-translator.gguf"'), llamaGuide);
    assert.ok(llamaGuide.includes('--gguf-source url --gguf-url "https://example.com/custom-translator.gguf"'));
    assert.ok(llamaGuide.includes('llama-server'));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.guide-modal', { state: 'detached', timeout: 2000 });
    assert.equal(await page.locator('[data-testid="install-translator-windows"]').isDisabled(), false);
    assert.equal(
      await page.locator('[data-testid="install-translator-wsl"]').isDisabled(),
      !selectedDistro,
      'WSL install button is enabled only when a WSL distro is available and selected'
    );

    // Uninstall the VNote-managed llama.cpp/GGUF install (Windows) through the confirm dialog.
    const uninstallTr = page.locator('[data-testid="uninstall-translator-btn"]');
    await uninstallTr.waitFor({ timeout: 3000 });
    await uninstallTr.click();
    await page.waitForSelector('.confirm-overlay .confirm-modal', { timeout: 3000 });
    assert.equal(await page.inputValue('#uninstall-component'), 'translator');
    assert.equal(await page.locator('[data-testid="uninstall-purge"]').isChecked(), true);
    await page.click('[data-testid="uninstall-confirm-btn"]');
    await page.waitForFunction(() => !document.querySelector('[data-testid="uninstall-translator-btn"]'), null, { timeout: 8000 });
    assert.equal(fs.existsSync(path.join(engineRoot6, 'llama')), false);
    assert.equal(fs.existsSync(path.join(engineRoot6, 'translator')), false);
    assert.equal(fs.existsSync(path.join(engineRoot6, 'venv')), true, 'ASR files must be untouched by translator uninstall');
    let manifest = manifestFile();
    assert.equal(manifest.windows.translator, undefined);
    assert.ok(manifest.windows.asr);

    // Uninstall the ASR engine (Windows) → VNote-managed dirs removed, manifest cleared.
    const uninstallAsr2 = page.locator('[data-testid="uninstall-asr-btn"]');
    await uninstallAsr2.click();
    await page.waitForSelector('.confirm-overlay .confirm-modal', { timeout: 3000 });
    assert.equal(await page.inputValue('#uninstall-component'), 'asr');
    await page.click('[data-testid="uninstall-confirm-btn"]');
    await page.waitForFunction(() => !document.querySelector('[data-testid="uninstall-asr-btn"]'), null, { timeout: 8000 });
    assert.equal(fs.existsSync(path.join(engineRoot6, 'venv')), false);
    assert.equal(fs.existsSync(path.join(engineRoot6, 'engine-src')), false);
    assert.equal(fs.existsSync(path.join(engineRoot6, 'models')), false);
    manifest = manifestFile();
    assert.equal(manifest.windows.asr, undefined);
    assert.equal(manifest.windows.translator, undefined);
    await page.screenshot({ path: path.join(SHOTS, '20-settings-local-uninstalled.png') });

    // Save WSL + custom model + llama GGUF choices and verify persisted preferences.
    await page.locator('.modal-foot .btn-primary').click();
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 4000 });
    const saved = prefsFile().prefs;
    assert.equal(saved.realtimeProvider, 'local');
    assert.equal(saved.localRuntime, 'wsl');
    if (selectedDistro) assert.equal(saved.localWslDistro, selectedDistro);
    assert.equal(saved.localAsrBackend, 'qwen3-asr');
    assert.equal(saved.localQwenModel, 'someone/Qwen3-ASR-1.7B-finetune');
    assert.equal(saved.translatorSource, 'local');
    assert.equal(saved.translatorLocalBaseUrl, 'http://127.0.0.1:8081/v1');
    assert.equal(saved.translatorLocalModel, 'translategemma');
    assert.equal(saved.translatorGgufSource, 'url');
    assert.equal(saved.translatorGgufUrl, 'https://example.com/custom-translator.gguf');
  });

  await step('no renderer errors during phase 6', async () => {
    assert.deepEqual(consoleErrors, []);
  });

  await app.close();
}
await mockEngine.close();
await mockLocalTranslator.close();
await mockCloudForLocal.close();


// ============================================================================
// Phase 7 — GitHub Copilot (SDK) AI notes provider with the fake backend
// ============================================================================
console.log('\nPhase 7: GitHub Copilot (SDK) provider for AI notes (fake backend)');
const userData7 = fs.mkdtempSync(path.join(os.tmpdir(), 'vnote-e2e-p7-'));
{
  const { app, page, consoleErrors } = await launch(
    userData7,
    baseEnv(userData7, { VNOTE_COPILOT_FAKE: '1', VNOTE_DEMO_SPEED: '0.18' })
  );

  await step('settings: GitHub Copilot provider — status, token, model picker, test connection and save', async () => {
    await page.click('button[title="Cài đặt"]');
    await page.waitForSelector('.settings-modal', { timeout: 4000 });
    await page.locator('.settings-tab[data-tab="ai"]').click();
    assert.equal(await page.locator('.provider-card[data-provider="copilot"]').count(), 1);
    await page.locator('.provider-card[data-provider="copilot"]').click();
    await page.waitForSelector('[data-provider-panel="copilot"]', { timeout: 3000 });
    // Wait for the real status result (the initial render briefly shows the empty-state text).
    await page.waitForFunction(
      () => {
        const text = document.querySelector('[data-testid="copilot-status"]')?.textContent || '';
        return text.includes('Chưa đăng nhập GitHub Copilot') || text.includes('mock-copilot-user');
      },
      null,
      { timeout: 8000 }
    );
    let statusText = await page.locator('[data-testid="copilot-status"]').innerText();
    assert.ok(statusText.includes('Chưa đăng nhập GitHub Copilot'), statusText);
    assert.ok(statusText.includes('Copilot runtime sẵn sàng'), statusText);

    // Classic PATs are not supported by Copilot; the status reflects that.
    await page.fill('#copilot-token', 'ghp_classic_token');
    await page.click('[data-testid="copilot-status-refresh"]');
    await page.waitForFunction(
      () => document.querySelector('[data-testid="copilot-status"]')?.textContent.includes('Classic PAT'),
      null,
      { timeout: 4000 }
    );

    // Fine-grained token: fetch models (builds the picker), then status flips to authenticated + quota.
    await page.fill('#copilot-token', 'github_pat_e2e_secret_token_1234');
    await page.locator('[data-provider-panel="copilot"] .btn-fetch-models').click();
    await page.waitForSelector('.model-picker-popover .model-option', { timeout: 6000 });
    assert.ok((await page.locator('.model-picker-popover .model-picker-head').textContent()).includes('3 model'));
    const options = await page.locator('.model-picker-popover .model-option .model-option-text').allTextContents();
    assert.deepEqual(options, ['auto', 'claude-sonnet-5-6', 'gpt-6']);
    await page.locator('.model-picker-popover .model-option', { hasText: 'gpt-6' }).click();
    await page.waitForSelector('.model-picker-popover', { state: 'detached', timeout: 2000 });
    assert.equal(await page.inputValue('#copilot-model'), 'gpt-6');
    await page.waitForFunction(
      () => document.querySelector('[data-testid="copilot-status"]')?.textContent.includes('mock-copilot-user'),
      null,
      { timeout: 6000 }
    );
    statusText = await page.locator('[data-testid="copilot-status"]').innerText();
    assert.ok(statusText.includes('token đã lưu'), statusText);
    assert.ok((await page.locator('[data-testid="copilot-quota-premium_interactions"]').innerText()).includes('258/300'));

    // Test connection with the unsaved draft token/model.
    await page.click('[data-testid="ai-test-btn"]');
    await page.waitForSelector('[data-testid="ai-test-result"].is-ok', { timeout: 8000 });
    const testText = await page.locator('[data-testid="ai-test-result"]').innerText();
    assert.ok(testText.includes('Kết nối GitHub Copilot thành công'), testText);
    assert.ok(testText.includes('gpt-6'), testText);
    assert.ok(testText.includes('258/300'), testText);
    await page.screenshot({ path: path.join(SHOTS, '21-settings-copilot.png') });
    await page.locator('.modal-foot .btn-primary').click();
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 4000 });

    const raw = JSON.parse(fs.readFileSync(path.join(userData7, 'settings.json'), 'utf8'));
    assert.equal(raw.prefs.aiProvider, 'copilot');
    assert.equal(raw.prefs.copilotModel, 'gpt-6');
    assert.equal(raw.prefs.anthropicBaseUrl, 'https://api.anthropic.com', 'other provider settings stay intact');
    assert.ok(raw.secrets?.copilot?.enc === true, 'Copilot token should be encrypted with safeStorage');
    assert.ok(!JSON.stringify(raw).includes('github_pat_e2e_secret_token_1234'), 'plaintext Copilot token must not be stored');

    // Reopen: provider/model/token state persists and status auto-refreshes from the stored token.
    await page.click('button[title="Cài đặt"]');
    await page.waitForSelector('.settings-modal', { timeout: 4000 });
    await page.locator('.settings-tab[data-tab="ai"]').click();
    await page.waitForSelector('[data-provider-panel="copilot"]', { timeout: 3000 });
    assert.equal(await page.locator('.provider-card[data-provider="copilot"]').getAttribute('aria-checked'), 'true');
    assert.equal(await page.inputValue('#copilot-model'), 'gpt-6');
    await page.waitForFunction(
      () => document.querySelector('[data-testid="copilot-status"]')?.textContent.includes('mock-copilot-user'),
      null,
      { timeout: 6000 }
    );
    const chips = await page.locator('.key-chip').allTextContents();
    assert.ok(chips.some((c) => c.includes('Đã lưu') && c.includes('••••1234')), JSON.stringify(chips));
    // Switching providers keeps the Copilot fields.
    await page.locator('.provider-card[data-provider="anthropic"]').click();
    assert.equal(await page.inputValue('#anthropic-base-url'), 'https://api.anthropic.com');
    await page.locator('.provider-card[data-provider="copilot"]').click();
    assert.equal(await page.inputValue('#copilot-model'), 'gpt-6');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 3000 });
  });

  await step('demo analysis runs through GitHub Copilot (mock) and renders real notes + suggestions', async () => {
    assert.equal(await page.locator('.notes-panel .note-banner').count(), 0);
    await page.click('.btn-demo');
    await page.waitForFunction(() => document.querySelectorAll('.turn-card').length >= 4, null, { timeout: 12000 });
    await page.click('.btn-suggest');
    await page.waitForSelector('.summary-card', { timeout: 8000 });
    const summary = await page.locator('.summary-card p').textContent();
    assert.ok(summary.includes('mock Copilot'), summary);
    assert.ok(summary.includes('gpt-6'), summary);
    assert.equal(await page.locator('.sim-chip').count(), 0, 'real Copilot analysis must not be marked simulated');
    assert.equal(await page.locator('.sugg-card').count(), 2);
    assert.ok((await page.locator('.notes-foot').textContent()).includes('gpt-6'));
    assert.equal(await page.locator('.notes-panel .inline-error').count(), 0);
    await page.screenshot({ path: path.join(SHOTS, '22-copilot-analysis.png') });
  });

  await step('no renderer errors during phase 7', async () => {
    assert.deepEqual(consoleErrors, []);
  });

  await app.close();
}

// Error mode with the same stored configuration (fresh launch forces a new session attempt).
{
  const { app, page, consoleErrors } = await launch(
    userData7,
    baseEnv(userData7, { VNOTE_COPILOT_FAKE: '1', VNOTE_COPILOT_FAKE_MODE: 'quota-error', VNOTE_DEMO_SPEED: '0.18' })
  );
  await step('Copilot quota/auth errors surface clearly and fall back to simulated demo notes', async () => {
    await page.click('.btn-demo');
    await page.waitForFunction(() => document.querySelectorAll('.turn-card').length >= 4, null, { timeout: 12000 });
    await page.click('.btn-suggest');
    await page.waitForSelector('.notes-panel .inline-error', { timeout: 8000 });
    const errText = await page.locator('.notes-panel .inline-error').textContent();
    assert.ok(errText.includes('hết quota'), errText);
    assert.ok(errText.includes('ghi chú mô phỏng'), errText);
    assert.equal(await page.locator('.sim-chip').count(), 1);
    assert.equal(await page.locator('.notes-panel .note-banner').count(), 0);
    assert.deepEqual(consoleErrors, []);
  });
  await app.close();
}


// ============================================================================
// Phase 8 — Multilingual meeting (vi <-> zh): language pair, ASR lock, prompts
// ============================================================================
console.log('\nPhase 8: multilingual meeting (Vietnamese <-> Chinese)');
const mockMultiEngine = await startMockLocalEngine({
  mic: { text: 'Tôi đồng ý.', language: 'vi' },
  system: { text: '是的，也弹了。', language: 'zh' }
});
const mockMultiTranslator = await startMockTranslator({
  protocol: 'openai',
  expectedKey: null,
  modelCount: 2,
  prefix: 'DỊCH',
  label: 'multilang'
});
const userData8 = fs.mkdtempSync(path.join(os.tmpdir(), 'vnote-e2e-p8-'));
fs.writeFileSync(
  path.join(userData8, 'settings.json'),
  JSON.stringify({
    prefs: {
      userName: 'An',
      contextText: 'Họp với đối tác Trung Quốc.',
      glossaryText: 'Northwind',
      realtimeProvider: 'local',
      localRuntime: 'external',
      localEngineUrl: mockMultiEngine.url,
      localAsrBackend: 'faster-whisper',
      localFasterWhisperModel: 'large-v3-turbo',
      localAsrDevice: 'cuda',
      translatorSource: 'cloud',
      translatorCloudProtocol: 'openai',
      translatorCloudBaseUrl: `${mockMultiTranslator.url}/v1`,
      translatorCloudModel: 'zh-translator',
      translatorPrompt: 'auto',
      partialTranslation: false,
      endpointMode: 'balanced'
    }
  })
);
{
  const { app, page, consoleErrors } = await launch(userData8, baseEnv(userData8));
  const prefsFile = () => JSON.parse(fs.readFileSync(path.join(userData8, 'settings.json'), 'utf8')).prefs;

  await step('settings: choose Vietnamese/Chinese language pair, preview, validation and CJK ASR hint', async () => {
    await page.click('button[title="Cài đặt"]');
    await page.waitForSelector('.settings-modal', { timeout: 4000 });
    await page.locator('.settings-tab[data-tab="meeting"]').click();
    await page.waitForSelector('[data-testid="language-section"]', { timeout: 3000 });
    assert.equal(await page.inputValue('#my-language'), 'vi');
    assert.equal(await page.inputValue('#counterpart-language'), 'en');
    assert.ok((await page.locator('[data-testid="language-preview"]').innerText()).includes('Mic (VI) → EN'));

    // Selecting Chinese as the counterpart language updates the preview and reveals the faster-whisper CJK hint.
    await page.selectOption('#counterpart-language', 'zh');
    const preview = await page.locator('[data-testid="language-preview"]').innerText();
    assert.ok(preview.includes('Mic (VI) → ZH'), preview);
    assert.ok(preview.includes('Hệ thống (ZH) → VI'), preview);

    await page.locator('.settings-tab[data-tab="realtime"]').click();
    await page.waitForSelector('[data-testid="cjk-model-hint"]', { timeout: 3000 });
    const hint = await page.locator('[data-testid="cjk-model-hint"]').innerText();
    assert.ok(hint.includes('Qwen3-ASR 1.7B'), hint);
    // Quick-select Qwen3-ASR in the draft (does not install anything), then switch back to faster-whisper.
    await page.locator('[data-testid="cjk-model-hint"] .link-btn').click();
    assert.equal(await page.locator('[data-panel="local"] .option-card[data-backend="qwen3-asr"]').getAttribute('aria-checked'), 'true');
    assert.equal(await page.inputValue('#local-asr-model'), 'Qwen/Qwen3-ASR-1.7B');
    await page.locator('[data-panel="local"] .option-card[data-backend="faster-whisper"]').click();
    assert.equal(await page.inputValue('#local-asr-model'), 'large-v3-turbo');

    // Validation: both languages cannot be the same.
    await page.locator('.settings-tab[data-tab="meeting"]').click();
    await page.selectOption('#my-language', 'zh');
    assert.ok((await page.locator('[data-testid="language-section"] .inline-error').innerText()).includes('phải khác nhau'));
    await page.locator('.modal-foot .btn-primary').click();
    await page.waitForFunction(
      () => document.querySelector('.settings-modal .inline-error')?.textContent.includes('phải khác nhau'),
      null,
      { timeout: 2500 }
    );
    assert.equal(await page.locator('.settings-modal').count(), 1);
    assert.equal(await page.locator('.settings-tab.is-active').getAttribute('data-tab'), 'meeting');
    await page.selectOption('#my-language', 'vi');

    // ASR language mode radio: default fixed; toggle auto and back.
    assert.equal(await page.locator('[data-language-mode="fixed"]').getAttribute('aria-checked'), 'true');
    await page.locator('[data-language-mode="auto"]').click();
    assert.equal(await page.locator('[data-language-mode="auto"]').getAttribute('aria-checked'), 'true');
    await page.locator('[data-language-mode="fixed"]').click();
    assert.equal(await page.locator('[data-language-mode="fixed"]').getAttribute('aria-checked'), 'true');
    await page.screenshot({ path: path.join(SHOTS, '23-settings-languages.png') });

    await page.locator('.modal-foot .btn-primary').click();
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 4000 });
    const saved = prefsFile();
    assert.equal(saved.myLanguage, 'vi');
    assert.equal(saved.counterpartLanguage, 'zh');
    assert.equal(saved.asrLanguageMode, 'fixed');
    assert.equal(saved.localAsrBackend, 'faster-whisper');

    // Reopen: values persist.
    await page.click('button[title="Cài đặt"]');
    await page.waitForSelector('.settings-modal', { timeout: 4000 });
    await page.locator('.settings-tab[data-tab="meeting"]').click();
    assert.equal(await page.inputValue('#my-language'), 'vi');
    assert.equal(await page.inputValue('#counterpart-language'), 'zh');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 3000 });
  });

  await step('live: Chinese system audio is labelled ZH -> VI and translated with Chinese -> Vietnamese prompt', async () => {
    const engineBefore = mockMultiEngine.state.connections.length;
    const translatorBefore = mockMultiTranslator.state.requests.length;
    await page.click('.btn-start');
    await page.waitForSelector('.live-badge.is-live', { timeout: 15000 });
    await page.waitForFunction(
      () => [...document.querySelectorAll('.turn-card')].some((c) => c.textContent.includes('DỊCH » 是的，也弹了。')),
      null,
      { timeout: 15000 }
    );
    await page.waitForFunction(
      () => [...document.querySelectorAll('.turn-card')].some((c) => c.textContent.includes('DỊCH » Tôi đồng ý.')),
      null,
      { timeout: 15000 }
    );

    const turns = await page.locator('.turn-card').evaluateAll((els) =>
      els.map((e) => ({
        channel: e.getAttribute('data-channel'),
        speaker: e.querySelector('.speaker-chip')?.textContent.trim(),
        dir: e.querySelector('.dir-chip')?.textContent.replace(/\s+/g, ''),
        orig: e.querySelector('.turn-original')?.textContent.trim(),
        trans: e.querySelector('.turn-translation')?.textContent.trim()
      }))
    );
    const systemTurn = turns.find((t) => t.orig === '是的，也弹了。');
    assert.deepEqual(systemTurn, {
      channel: 'system',
      speaker: 'Đối tác',
      dir: 'ZHVI',
      orig: '是的，也弹了。',
      trans: 'DỊCH » 是的，也弹了。'
    });
    const micTurn = turns.find((t) => t.orig === 'Tôi đồng ý.');
    assert.deepEqual(micTurn, {
      channel: 'mic',
      speaker: 'Bạn',
      dir: 'VIZH',
      orig: 'Tôi đồng ý.',
      trans: 'DỊCH » Tôi đồng ý.'
    });

    // ASR config: mic locked to vi, system locked to zh, pair sent as languageHints.
    const conns = mockMultiEngine.state.connections.slice(engineBefore);
    assert.equal(conns.length, 2, 'mic + system connections');
    assert.deepEqual(
      conns.map((c) => ({ language: c.config.language, hints: c.config.languageHints, backend: c.config.backend })),
      [
        { language: 'vi', hints: ['vi', 'zh'], backend: 'faster-whisper' },
        { language: 'zh', hints: ['vi', 'zh'], backend: 'faster-whisper' }
      ]
    );

    // Translator prompts must use the actual languages and forbid commentary about the source text.
    const reqs = mockMultiTranslator.state.requests.slice(translatorBefore).filter((r) => r.url === '/v1/chat/completions');
    assert.ok(reqs.length >= 2, 'translator called for both channels');
    const sysReq = reqs.find((r) => r.body.messages.at(-1).content === '是的，也弹了。');
    const micReq = reqs.find((r) => r.body.messages.at(-1).content === 'Tôi đồng ý.');
    assert.ok(sysReq && micReq, JSON.stringify(reqs.map((r) => r.body.messages.at(-1).content)));
    const sysPrompt = sysReq.body.messages[0].content;
    assert.ok(sysPrompt.includes('from Chinese to Vietnamese'), sysPrompt);
    assert.ok(sysPrompt.includes('Always translate as Vietnamese'), sysPrompt);
    assert.ok(sysPrompt.includes('Never comment on the source text'), sysPrompt);
    const micPrompt = micReq.body.messages[0].content;
    assert.ok(micPrompt.includes('from Vietnamese to Chinese'), micPrompt);
    assert.ok(micPrompt.includes('Always translate as Chinese'), micPrompt);
    await page.screenshot({ path: path.join(SHOTS, '24-live-multilingual.png') });

    await page.click('.btn-stop');
    await page.waitForSelector('.btn-start', { timeout: 8000 });
  });

  await step('auto-detect mode omits the locked ASR language but keeps the configured hints', async () => {
    await page.click('button[title="Cài đặt"]');
    await page.waitForSelector('.settings-modal', { timeout: 4000 });
    await page.locator('.settings-tab[data-tab="meeting"]').click();
    await page.locator('[data-language-mode="auto"]').click();
    await page.locator('.modal-foot .btn-primary').click();
    await page.waitForSelector('.settings-modal', { state: 'detached', timeout: 4000 });
    assert.equal(prefsFile().asrLanguageMode, 'auto');

    const engineBefore = mockMultiEngine.state.connections.length;
    await page.click('.btn-start');
    await page.waitForSelector('.live-badge.is-live', { timeout: 15000 });
    await page.waitForFunction(
      () => [...document.querySelectorAll('.turn-card')].some((c) => c.textContent.includes('DỊCH » 是的，也弹了。')),
      null,
      { timeout: 15000 }
    );
    const conns = mockMultiEngine.state.connections.slice(engineBefore);
    assert.equal(conns.length, 2);
    for (const conn of conns) {
      assert.equal('language' in conn.config, false, 'auto mode must not lock a language');
      assert.deepEqual(conn.config.languageHints, ['vi', 'zh']);
    }
    await page.click('.btn-stop');
    await page.waitForSelector('.btn-start', { timeout: 8000 });
  });

  await step('no renderer errors during phase 8', async () => {
    assert.deepEqual(consoleErrors, []);
  });

  await app.close();
}
await mockMultiEngine.close();
await mockMultiTranslator.close();

// ============================================================================
// Summary
// ============================================================================
console.log('\n========================================');
console.log(`E2E: ${results.length - failed}/${results.length} passed`);
if (failed > 0) {
  console.log('Failed steps:');
  for (const r of results.filter((x) => !x.ok)) console.log(' -', r.name);
  process.exit(1);
}
