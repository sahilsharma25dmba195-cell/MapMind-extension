"""Run with Python, Playwright and Chromium. No network or API key needed."""
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1] / "mapmind-extension"
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path="/usr/bin/chromium")
    page = browser.new_page(viewport={"width": 388, "height": 600})
    page.route("https://test.local/**", lambda r: r.fulfill(path=root / r.request.url.split("local/")[-1].split("?")[0]))
    page.add_init_script("""
      let listener;
      const data = {openai_api_key: 'sk-test'};
      chrome.storage = {local: {
        get: (keys, cb) => cb(data),
        set: (values, cb) => { Object.assign(data, values); cb(); }
      }};
      chrome.tabs = {
        query: (q, cb) => cb([{id: 1, title: 'Photos of the year 2026',
          url: 'https://www.morningbrew.com/issues/photos-of-the-year-2026'}]),
        sendMessage: (id, m, cb) => {
          const msg = {requestId: m.requestId, action: 'mapmind:page-content'};
          listener({...msg, error: {code: 'low_quality_content'}}, {tab: {id}, frameId: 0});
          if (m.issue && !location.search) {
            const text = 'Sample newsletter text. '.repeat(1000);
            setTimeout(() => listener({...msg, payload: {text, charCount:30000, wasTruncated:true}},
              {tab:{id}, frameId:3}), 50);
          }
          cb();
        }
      };
      chrome.scripting = {executeScript: (args, cb) => cb()};
      chrome.runtime = {
        onMessage: {addListener: fn => listener = fn, removeListener: () => {}},
        sendMessage: (msg, cb) => {
          if (msg.text) window.sent = msg.text;
          if (msg.notes) window.notes = msg.notes;
          cb({success: true, tabId: 2, notes: [{title:'Demo'}]});
        }
      };
    """)
    page.set_default_timeout(5000)
    page.goto("https://test.local/popup.html")
    page.wait_for_selector("#sourceText")
    assert len(page.input_value("#sourceText").split()) == 3000
    assert page.locator("body").bounding_box()["height"] < 600
    page.fill("#sourceText", "Edited text")
    page.click("#extractButton")
    page.wait_for_selector("#successState")
    assert page.evaluate("window.sent") == "Edited text"
    assert page.evaluate("window.notes[0].title") == "Demo"
    page.goto("https://test.local/popup.html?paste")
    page.fill("#manualText", "newsletter " * 3001)
    page.click("#retryButton")
    page.wait_for_selector("#successState")
    assert page.evaluate("window.sent.split(' ').length") == 3000
    browser.close()
