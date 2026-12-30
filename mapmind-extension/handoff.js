// MapMind starts polling sessionStorage on first render. Seed it before that navigation.
if (location.href === "https://themapmind.com/?mapmindStage=1") {
  (async () => {
    const notes = await chrome.runtime.sendMessage({ action: "stageNotes" });
    if (!notes) return;
    try {
      sessionStorage.setItem("mapmind_pending_import", notes);
    } catch {
      alert("Allow site storage for MapMind, then reload this tab to retry the import.");
      return;
    }
    await chrome.runtime.sendMessage({ action: "notesStaged" });
    location.replace("https://themapmind.com/?import=true");
  })();
}
