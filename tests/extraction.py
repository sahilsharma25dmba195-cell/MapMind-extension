"""Run with Python, Playwright and Chromium installed."""
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1] / "mapmind-extension"
story = "The company announced a change in leadership after a long board meeting on Friday evening. " * 7
issue = f"<table><tr><td><h2>Jensanity</h2><p>{story}</p></td></tr></table>"

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path="/usr/bin/chromium")

    def extract(html, brew=False):
        page = browser.new_page()
        page.set_content(html)
        page.evaluate("""window.chrome.runtime = {
          onMessage: {addListener: fn => window.extract = fn},
          sendMessage: result => window.result = result
        }""")
        for script in ["limits.js", "vendor/Readability.js", "content.js"]:
            page.add_script_tag(path=ROOT / script)
        result = page.evaluate("""issue => {
          window.extract({issue, action: "mapmind:extract-page-content"}, {}, () => {});
          return window.result;
        }""", brew)
        page.close()
        return result

    embedded = extract(f'<iframe srcdoc="{issue}"></iframe>')["payload"]
    assert embedded["sourceSelector"] == "newsletter" and story.strip() in embedded["text"]
    assert story.strip() in extract(issue)["payload"]["text"]
    assert "error" in extract("<nav>" + "<a href='/'>More stories</a> " * 100 + "</nav>")
    assert "error" in extract("<main><p>Too short.</p></main>")
    article = extract(f"<article><p>{story * 40}</p></article>")["payload"]
    assert article["wasTruncated"] and len(article["text"].split()) == 3000
    short = extract(f"<main><span>{story[:260]}</span></main>")["payload"]
    assert short["text"].startswith("The company")
    sandbox = f'<iframe sandbox srcdoc="<nav>Menu</nav>{issue}<script>ignore()</script>"></iframe>'
    recovered = extract(sandbox, brew=True)["payload"]
    assert story.strip() in recovered["text"] and recovered["sourceSelector"] == "frame"
    assert "Menu" not in recovered["text"] and "ignore()" not in recovered["text"]
    assert "error" in extract(sandbox)
    browser.close()
