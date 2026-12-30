const STORAGE_KEY = "openai_api_key";
const PROVIDER_STORAGE_KEY = "ai_provider";
const REQUEST_LOCKS_KEY = "mapmind_request_locks";
const REQUEST_LOCK_TTL_MS = 90000;
const VERSION = "1.4.0";
const REQUEST_ACTION = "mapmind:extract-page-content";
const RESPONSE_ACTION = "mapmind:page-content";

const PROVIDERS = {
  openai: {
    label: "OpenAI",
    placeholder: "sk-...",
    setupLabel: "Enter your OpenAI API key",
    settingsLabel: "OpenAI API key",
    helperText: "Get your key at platform.openai.com - requires credits",
    linkLabel: "Get your API key at platform.openai.com",
    linkUrl: "https://platform.openai.com/api-keys",
    dashboardUrl: "https://platform.openai.com/settings/organization/billing/overview",
    validate: (apiKey) => apiKey.startsWith("sk-")
  },
  groq: {
    label: "Groq",
    placeholder: "gsk_...",
    setupLabel: "Enter your Groq API key",
    settingsLabel: "Groq API key",
    helperText: "Get your free key at console.groq.com - no payment needed",
    linkLabel: "Get your API key at console.groq.com",
    linkUrl: "https://console.groq.com/keys",
    dashboardUrl: "https://console.groq.com/keys",
    validate: (apiKey) => apiKey.startsWith("gsk_")
  },
  perplexity: {
    label: "Perplexity",
    placeholder: "pplx-...",
    setupLabel: "Enter your Perplexity API key",
    settingsLabel: "Perplexity API key",
    helperText: "Get your key at perplexity.ai/settings/api - requires credits",
    linkLabel: "Get your API key at perplexity.ai/settings/api",
    linkUrl: "https://perplexity.ai/settings/api",
    dashboardUrl: "https://perplexity.ai/settings/api",
    validate: (apiKey) => apiKey.startsWith("pplx-")
  },
  gemini: {
    label: "Google Gemini",
    placeholder: "AIza...",
    setupLabel: "Enter your Google Gemini API key",
    settingsLabel: "Google Gemini API key",
    helperText: "Get your free key at aistudio.google.com - no payment needed",
    linkLabel: "Get your API key at aistudio.google.com",
    linkUrl: "https://aistudio.google.com/app/apikey",
    dashboardUrl: "https://aistudio.google.com/app/apikey",
    validate: (apiKey) => apiKey.startsWith("AIza")
  }
};

const inFlightRequests = new Map();
const state = {
  instanceId: `popup-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  apiKey: "",
  provider: "openai",
  activeTabId: null,
  currentPageTitle: "Current page",
  currentPageText: "",
  currentPageMetadata: createEmptyPageMetadata(),
  lastNotes: [],
  lastImportTabId: null,
  loadingTimerId: null,
  lastNonSettingsState: "ready",
  errorAction: null,
  errorRetryLabel: "Try again",
  showRetryAction: true
};

const elements = {};

document.addEventListener("DOMContentLoaded", initializePopup);

function createEmptyPageMetadata() {
  return {
    sourceSelector: "",
    charCount: 0,
    wasTruncated: false
  };
}

async function initializePopup() {
  cacheElements();
  bindEvents();
  elements.versionText.textContent = `Extension version ${VERSION}`;
  setRequestButtonsBusy(false);

  try {
    const result = await storageGet([STORAGE_KEY, PROVIDER_STORAGE_KEY]);
    state.apiKey = String(result[STORAGE_KEY] || "").trim();
    state.provider = getProviderKey(result[PROVIDER_STORAGE_KEY]);
    syncProviderInputs();
    syncApiInputs();
    updateProviderUI();

    if (!state.apiKey) {
      showState("setup");
      return;
    }

    await initializeReadyView();
  } catch (error) {
    showErrorState(error || "Failed to load extension settings");
  }
}

function cacheElements() {
  elements.setupState = document.getElementById("setupState");
  elements.readyState = document.getElementById("readyState");
  elements.loadingState = document.getElementById("loadingState");
  elements.successState = document.getElementById("successState");
  elements.errorState = document.getElementById("errorState");
  elements.settingsState = document.getElementById("settingsState");
  elements.settingsToggle = document.getElementById("settingsToggle");
  elements.setupProvider = document.getElementById("setupProvider");
  elements.settingsProvider = document.getElementById("settingsProvider");
  elements.setupProviderHelper = document.getElementById("setupProviderHelper");
  elements.settingsProviderHelper = document.getElementById("settingsProviderHelper");
  elements.setupProviderLink = document.getElementById("setupProviderLink");
  elements.setupApiKey = document.getElementById("setupApiKey");
  elements.settingsApiKey = document.getElementById("settingsApiKey");
  elements.setupApiKeyLabel = document.getElementById("setupApiKeyLabel");
  elements.settingsApiKeyLabel = document.getElementById("settingsApiKeyLabel");
  elements.setupSaveButton = document.getElementById("setupSaveButton");
  elements.settingsSaveButton = document.getElementById("settingsSaveButton");
  elements.settingsBackButton = document.getElementById("settingsBackButton");
  elements.pageTitle = document.getElementById("pageTitle");
  elements.extractButton = document.getElementById("extractButton");
  elements.loadingTitle = document.getElementById("loadingTitle");
  elements.successSubtext = document.getElementById("successSubtext");
  elements.errorMessage = document.getElementById("errorMessage");
  elements.retryButton = document.getElementById("retryButton");
  elements.errorActionButton = document.getElementById("errorActionButton");
  elements.openImportButton = document.getElementById("openImportButton");
  elements.extractAnotherButton = document.getElementById("extractAnotherButton");
  elements.versionText = document.querySelector(".version-text");
}

function wordStatus(value, truncated = false) {
  const result = mapMindLimit(value);
  const count = result.words.toLocaleString("en-US");
  return truncated || result.wasTruncated
    ? 'Only the first ' + count + ' words will be used'
    : count + ' / 3,000 words · Up to 15 notes';
}

function bindEvents() {
  elements.setupSaveButton.addEventListener("click", handleInitialKeySave);
  elements.settingsSaveButton.addEventListener("click", handleSettingsKeySave);
  elements.settingsBackButton.addEventListener("click", () => showState(state.lastNonSettingsState || "ready"));
  document.getElementById("sourceText").addEventListener("input", event => {
    document.getElementById("pageStats").textContent = wordStatus(event.target.value);
  });
  elements.extractButton.addEventListener("click", () => handleExtractAndImport());
  const manual = document.getElementById("manualText");
  manual.addEventListener("input", () => {
    document.getElementById("manualStats").textContent = wordStatus(manual.value);
    elements.retryButton.textContent = manual.value.trim() ? "Create notes from pasted text" : state.errorRetryLabel;
  });
  elements.retryButton.addEventListener("click", () => {
    const text = document.getElementById("manualEntry").classList.contains("hidden") ? "" : manual.value.trim();
    handleExtractAndImport(text);
  });
  elements.errorActionButton.addEventListener("click", handleErrorAction);
  elements.settingsToggle.addEventListener("click", openSettings);
  elements.openImportButton.addEventListener("click", focusImportTab);
  elements.setupProvider.addEventListener("change", handleProviderSelectionChange);
  elements.settingsProvider.addEventListener("change", handleProviderSelectionChange);
  elements.extractAnotherButton.addEventListener("click", async () => {
    try {
      await initializeReadyView();
    } catch (error) {
      showErrorState(error || "Unable to refresh this page");
    }
  });
  elements.setupApiKey.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      handleInitialKeySave();
    }
  });
  elements.settingsApiKey.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      handleSettingsKeySave();
    }
  });
}

async function initializeReadyView() {
  clearLoadingTimer();
  state.lastNotes = [];
  state.lastImportTabId = null;
  state.currentPageText = "";
  state.currentPageMetadata = createEmptyPageMetadata();

  const activeTab = await queryActiveTab();
  state.activeTabId = activeTab.id;
  state.issue = /^https:\/\/([a-z0-9-]+\.)*morningbrew\.com\/.*issues\//i.test(activeTab.url);
  document.getElementById("preview").open = false;
  document.getElementById("sourceText").value = "";
  state.currentPageTitle = truncateText(activeTab.title || "Current page", 60);
  elements.pageTitle.textContent = state.currentPageTitle;
  document.getElementById("sourceHost").textContent = activeTab.url
    ? new URL(activeTab.url).hostname.replace(/^www\./, "") || "Current page" : "Current page";
  document.getElementById("pageStats").textContent = "Reading page…";
  showState("ready");
  elements.extractButton.disabled = true;
  document.getElementById("preview").classList.add("hidden");

  try {
    let pageData;
    try {
      pageData = await requestPageContent(activeTab.id);
    } catch (error) {
      if (!state.issue || !isNonBlockingExtractionError(error)) throw error;
      // A dynamically inserted newsletter frame may still be registering its listener.
      pageData = await requestPageContent(activeTab.id);
    }
    if (getVisibleStateName() !== "ready" && getVisibleStateName() !== "settings") return;
    applyPageData(pageData, activeTab.title || "Current page");
  } catch (error) {
    if (getVisibleStateName() === "settings") {
      document.getElementById("pageStats").textContent = "No article detected. Paste text below.";
      document.getElementById("preview").open = true;
      return;
    }
    if (getVisibleStateName() !== "ready") return;
    document.getElementById("pageStats").textContent = "No article detected";
    if (!isNonBlockingExtractionError(error)) {
      throw error;
    }
    showErrorState(error);
  } finally {
    elements.extractButton.disabled = false;
    document.getElementById("preview").classList.remove("hidden");
  }
}

function applyPageData(pageData, fallbackTitle) {
  state.currentPageTitle = truncateText(pageData.title || fallbackTitle || "Current page", 60);
  document.getElementById("pageStats").textContent = wordStatus(pageData.text, pageData.wasTruncated);
  document.getElementById("sourceText").value = pageData.text;
  if (pageData.sourceSelector === "selection" || pageData.sourceSelector === "frame") {
    document.getElementById("preview").open = true;
    document.getElementById("pageStats").textContent += pageData.sourceSelector === "frame" ? " · Embedded story" : " · Selection";
  }
  state.currentPageText = pageData.text;
  state.currentPageMetadata = {
    sourceSelector: String(pageData.sourceSelector || "").trim(),
    charCount: Number(pageData.charCount) || 0,
    wasTruncated: Boolean(pageData.wasTruncated)
  };
  elements.pageTitle.textContent = state.currentPageTitle;
}

function isNonBlockingExtractionError(error) {
  const normalizedError = normalizeError(error);
  return normalizedError.code === "low_quality_content" || normalizedError.code === "unsupported_page";
}

async function handleInitialKeySave() {
  try {
    const apiKey = elements.setupApiKey.value.trim();
    const provider = getProviderKey(elements.setupProvider.value);
    if (!isValidApiKey(apiKey, provider)) {
      showErrorState({
        code: "invalid_api_key",
        message: getInvalidKeyMessage(provider)
      });
      return;
    }

    await saveSettings(apiKey, provider);
    await initializeReadyView();
  } catch (error) {
    showErrorState(error || "Failed to save your API key");
  }
}

async function handleSettingsKeySave() {
  try {
    const apiKey = elements.settingsApiKey.value.trim();
    const provider = getProviderKey(elements.settingsProvider.value);
    if (!isValidApiKey(apiKey, provider)) {
      showErrorState({
        code: "invalid_api_key",
        message: getInvalidKeyMessage(provider)
      });
      return;
    }

    await saveSettings(apiKey, provider);
    await initializeReadyView();
  } catch (error) {
    showErrorState(error || "Failed to update your API key");
  }
}

async function handleExtractAndImport(pastedText = "") {
  const tabId = state.activeTabId;

  if (!state.apiKey) {
    showState("setup");
    return;
  }

  if (typeof tabId !== "number") {
    showErrorState("No active tab found");
    return;
  }

  if (inFlightRequests.has(tabId)) {
    showErrorState({ code: "request_in_progress" });
    return;
  }

  let requestLock = null;
  inFlightRequests.set(tabId, "pending");
  setRequestButtonsBusy(true);

  try {
    requestLock = await acquireRequestLock(tabId);
    if (!requestLock) {
      showErrorState({ code: "request_in_progress" });
      return;
    }

    inFlightRequests.set(tabId, requestLock.token);
    showLoadingState();

    const retry = !document.getElementById("manualEntry").classList.contains("hidden");
    const preview = document.getElementById("sourceText").value;
    const text = retry ? pastedText : preview;
    let pageData;
    if (text === state.currentPageText && text) {
      pageData = { text, ...state.currentPageMetadata };
    } else if (text || (!retry && state.currentPageText)) {
      pageData = { ...mapMindLimit(text), charCount: text.length, sourceSelector: "edited" };
    } else {
      pageData = await requestPageContent(tabId);
    }
    applyPageData(pageData, state.currentPageTitle);

    if (!state.currentPageText) {
      throw {
        code: "low_quality_content",
        message: "This page does not contain enough readable article text to extract notes."
      };
    }

    const response = await runtimeSendMessage({
      action: "convertToNotes",
      text: state.currentPageText,
      apiKey: state.apiKey,
      provider: state.provider,
      pageMetadata: state.currentPageMetadata
    });

    if (!response?.success) {
      showErrorState(response?.error || "Failed to convert article");
      return;
    }

    const notes = Array.isArray(response.notes) ? response.notes : [];
    state.lastNotes = notes;
    // Activating the destination tab closes the popup and cancels pending cleanup.
    await releaseRequestLock(requestLock);
    requestLock = null;
    await launchImport(notes);
    showSuccessState(notes.length);
  } catch (error) {
    showErrorState(error || "Something went wrong");
  } finally {
    inFlightRequests.delete(tabId);
    setRequestButtonsBusy(false);
    await releaseRequestLock(requestLock);
  }
}

async function handleErrorAction() {
  if (!state.errorAction) {
    return;
  }

  if (state.errorAction.type === "settings") {
    openSettings();
    return;
  }

  if (state.errorAction.type === "external" && state.errorAction.url) {
    try {
      await createTab(state.errorAction.url, true);
    } catch (error) {
      showErrorState(error || "Unable to open the requested page");
    }
  }
}

async function focusImportTab() {
  if (state.lastImportTabId) {
    try {
      await updateTab(state.lastImportTabId, { active: true });
      window.close();
      return;
    } catch (error) {
      state.lastImportTabId = null;
    }
  }

  try {
    await launchImport(state.lastNotes);
  } catch (error) {
    showErrorState(error);
  }
}

async function launchImport(notes) {
  const result = await runtimeSendMessage({ action: "openMapMindImport", notes });
  if (!result?.tabId) throw new Error(result?.error || "Could not open MapMind.");
  state.lastImportTabId = result.tabId;
}

async function saveSettings(apiKey, provider) {
  await storageSet({
    [STORAGE_KEY]: apiKey,
    [PROVIDER_STORAGE_KEY]: provider
  });
  state.apiKey = apiKey;
  state.provider = provider;
  syncApiInputs();
  syncProviderInputs();
  updateProviderUI();
}

function syncApiInputs() {
  elements.setupApiKey.value = state.apiKey;
  elements.settingsApiKey.value = state.apiKey;
}

function syncProviderInputs() {
  elements.setupProvider.value = state.provider;
  elements.settingsProvider.value = state.provider;
}

function updateProviderUI() {
  const provider = getProviderConfig(state.provider);
  document.getElementById("providerName").textContent = provider.label;
  elements.setupApiKey.placeholder = provider.placeholder;
  elements.settingsApiKey.placeholder = provider.placeholder;
  elements.setupApiKeyLabel.textContent = provider.setupLabel;
  elements.settingsApiKeyLabel.textContent = provider.settingsLabel;
  elements.setupProviderHelper.textContent = provider.helperText;
  elements.settingsProviderHelper.textContent = provider.helperText;
  elements.setupProviderLink.href = provider.linkUrl;
  elements.setupProviderLink.textContent = provider.linkLabel;
}

function handleProviderSelectionChange(event) {
  state.provider = getProviderKey(event.target.value);
  syncProviderInputs();
  updateProviderUI();
}

function openSettings() {
  state.lastNonSettingsState = getVisibleStateName();
  syncProviderInputs();
  syncApiInputs();
  updateProviderUI();
  showState("settings");
  elements.settingsApiKey.focus();
  elements.settingsApiKey.select();
}

function showLoadingState() {
  showState("loading");
  elements.loadingTitle.textContent = "Extracting article...";
  clearLoadingTimer();
  state.loadingTimerId = window.setTimeout(() => {
    if (getVisibleStateName() === "loading") {
      elements.loadingTitle.textContent = "Converting to notes...";
    }
  }, 2000);
}

function showSuccessState(noteCount) {
  const label = noteCount === 1 ? "note" : "notes";
  clearLoadingTimer();
  state.errorAction = null;
  state.errorRetryLabel = "Try again";
  state.showRetryAction = true;
  elements.successSubtext.textContent = `${noteCount} ${label} extracted from this article`;
  showState("success");
}

function showErrorState(errorInput) {
  clearLoadingTimer();
  const error = normalizeError(errorInput);
  const presentation = getErrorPresentation(error);
  state.errorAction = presentation.action;
  state.errorRetryLabel = presentation.retryLabel;
  state.showRetryAction = presentation.showRetryAction;
  elements.errorMessage.textContent = presentation.message;
  document.getElementById("manualEntry").classList.toggle("hidden", !isNonBlockingExtractionError(error));
  document.getElementById("manualText").value = "";
  document.getElementById("manualStats").textContent = "";
  renderErrorStateControls();
  showState("error");
}

function showState(stateName) {
  const mapping = {
    setup: elements.setupState,
    ready: elements.readyState,
    loading: elements.loadingState,
    success: elements.successState,
    error: elements.errorState,
    settings: elements.settingsState
  };

  Object.values(mapping).forEach((element) => element.classList.add("hidden"));
  mapping[stateName].classList.remove("hidden");

  const showSettingsToggle = stateName === "ready";
  elements.settingsToggle.classList.toggle("hidden", !showSettingsToggle);

  if (stateName !== "settings") {
    state.lastNonSettingsState = stateName;
  }
}

function getVisibleStateName() {
  const states = [
    ["setup", elements.setupState],
    ["ready", elements.readyState],
    ["loading", elements.loadingState],
    ["success", elements.successState],
    ["error", elements.errorState],
    ["settings", elements.settingsState]
  ];

  for (const [name, element] of states) {
    if (!element.classList.contains("hidden")) {
      return name;
    }
  }

  return "ready";
}

function clearLoadingTimer() {
  if (state.loadingTimerId) {
    window.clearTimeout(state.loadingTimerId);
    state.loadingTimerId = null;
  }
}

function renderErrorStateControls() {
  elements.retryButton.textContent = state.errorRetryLabel;
  elements.retryButton.classList.toggle("hidden", !state.showRetryAction);

  if (!state.errorAction) {
    elements.errorActionButton.classList.add("hidden");
    elements.errorActionButton.textContent = "";
    return;
  }

  elements.errorActionButton.textContent = state.errorAction.label;
  elements.errorActionButton.classList.remove("hidden");
}

function setRequestButtonsBusy(isBusy) {
  elements.extractButton.disabled = isBusy;
  elements.retryButton.disabled = isBusy;
  elements.extractAnotherButton.disabled = isBusy;
}

function normalizeError(errorInput) {
  if (errorInput && typeof errorInput === "object" && !Array.isArray(errorInput)) {
    const code = String(errorInput.code || "generic_error");
    const message =
      typeof errorInput.message === "string" && errorInput.message.trim()
        ? errorInput.message.trim()
        : "Something went wrong";
    return { code, message };
  }

  return {
    code: "generic_error",
    message: String(errorInput || "Something went wrong")
  };
}

function getErrorPresentation(error) {
  const provider = getProviderConfig(state.provider);

  switch (error.code) {
    case "invalid_api_key":
      return {
        message: `Invalid ${provider.label} API key - please check your key in settings`,
        showRetryAction: false,
        retryLabel: "Try again",
        action: {
          type: "settings",
          label: "Check your API key"
        }
      };
    case "insufficient_quota":
      return {
        message: `${provider.label} quota reached - add credits or wait for quota to reset, then try again`,
        showRetryAction: false,
        retryLabel: "Try again",
        action: {
          type: "external",
          label: `Open ${provider.label} dashboard`,
          url: provider.dashboardUrl
        }
      };
    case "rate_limited":
      return {
        message: `${provider.label} rate limit reached - please wait a moment and try again`,
        showRetryAction: true,
        retryLabel: "Try again",
        action: null
      };
    case "server_error":
      return {
        message: `${provider.label} server error - please try again in a few seconds`,
        showRetryAction: true,
        retryLabel: "Try again",
        action: null
      };
    case "invalid_json":
      return {
        message: "The AI response was not valid JSON - please try again",
        showRetryAction: true,
        retryLabel: "Try again",
        action: null
      };
    case "invalid_note_schema":
      return {
        message: "The AI returned notes in the wrong format. Try again to regenerate them.",
        showRetryAction: true,
        retryLabel: "Try again",
        action: null
      };
    case "low_quality_content":
    case "unsupported_page":
      return {
        message: "We couldn’t read enough text. Wait for the page to load and retry, or paste the story below.",
        showRetryAction: true,
        retryLabel: "Retry page",
        action: null
      };
    case "request_timeout":
      return {
        message: `${provider.label} took too long to respond - please try again`,
        showRetryAction: true,
        retryLabel: "Try again",
        action: null
      };
    case "request_in_progress":
      return {
        message: "An import is already running for this tab. Wait for it to finish, then try again.",
        showRetryAction: false,
        retryLabel: "Try again",
        action: null
      };
    default:
      return {
        message: error.message || "Something went wrong",
        showRetryAction: true,
        retryLabel: "Try again",
        action: null
      };
  }
}

function isValidApiKey(apiKey, provider) {
  return getProviderConfig(provider).validate(apiKey);
}

function getProviderKey(value) {
  return Object.prototype.hasOwnProperty.call(PROVIDERS, value) ? value : "openai";
}

function getProviderConfig(provider) {
  return PROVIDERS[getProviderKey(provider)];
}

function getInvalidKeyMessage(provider) {
  const providerConfig = getProviderConfig(provider);
  const prefix = providerConfig.placeholder.replace("...", "");
  return `Please enter a valid ${providerConfig.label} API key starting with ${prefix}`;
}

function truncateText(value, maxLength) {
  if (value.length <= maxLength) {
    return value;
  }

  return `${value.slice(0, maxLength - 1).trimEnd()}...`;
}

async function requestPageContent(tabId) {
  if (!tabId) {
    throw new Error("No active tab found");
  }

  try {
    await executeScript(tabId);
  } catch (error) {
    throw { code: "unsupported_page" };
  }

  const requestId = `mapmind-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const issue = state.issue;
  return new Promise((resolve, reject) => {
    let best;
    let failure;
    let settle;
    function finish() {
      cleanup();
      if (best) resolve(best);
      else reject(failure || { code: "low_quality_content" });
    }
    const timeoutId = window.setTimeout(() => {
      finish();
    }, 5000);

    function cleanup() {
      window.clearTimeout(timeoutId);
      window.clearTimeout(settle);
      chrome.runtime.onMessage.removeListener(onMessage);
    }

    function onMessage(message, sender) {
      if (!message || message.action !== RESPONSE_ACTION || message.requestId !== requestId) {
        return;
      }

      if (sender?.tab?.id !== tabId) {
        return;
      }

      const candidate = message.payload;
      if (candidate?.text) {
        // Prefer an explicit selection, then the longest readable issue body.
        const selected = candidate.sourceSelector === "selection";
        if (!best || selected || (best.sourceSelector !== "selection" && candidate.charCount > best.charCount)) {
          best = { ...candidate };
          if (sender.frameId && !selected) {
            best.sourceSelector = "frame";
            best.title = state.currentPageTitle;
          }
        }
      } else if (!sender.frameId) {
        failure = message.error;
      }
      if (!issue) finish();
      else {
        window.clearTimeout(settle);
        settle = window.setTimeout(finish, best ? 350 : 900);
      }
    }

    chrome.runtime.onMessage.addListener(onMessage);
    chrome.tabs.sendMessage(tabId, { action: REQUEST_ACTION, requestId, issue }, () => {
      const runtimeError = chrome.runtime.lastError;
      if (!runtimeError) {
        return;
      }

      cleanup();
      reject({ code: "unsupported_page" });
    });
  });
}

async function acquireRequestLock(tabId) {
  const locks = await readRequestLocks();
  const currentLock = locks[String(tabId)];

  if (currentLock) {
    return null;
  }

  const lock = {
    token: `${state.instanceId}-${tabId}-${Date.now()}`,
    createdAt: Date.now()
  };

  const nextLocks = {
    ...locks,
    [String(tabId)]: lock
  };

  await storageSet({ [REQUEST_LOCKS_KEY]: nextLocks });

  const confirmedLocks = await readRequestLocks();
  return confirmedLocks[String(tabId)]?.token === lock.token
    ? { tabId, token: lock.token }
    : null;
}

async function releaseRequestLock(lock) {
  if (!lock) {
    return;
  }

  const locks = await readRequestLocks();
  if (locks[String(lock.tabId)]?.token !== lock.token) {
    return;
  }

  delete locks[String(lock.tabId)];
  await storageSet({ [REQUEST_LOCKS_KEY]: locks });
}

async function readRequestLocks() {
  const result = await storageGet([REQUEST_LOCKS_KEY]);
  const rawLocks =
    result[REQUEST_LOCKS_KEY] && typeof result[REQUEST_LOCKS_KEY] === "object"
      ? result[REQUEST_LOCKS_KEY]
      : {};
  const now = Date.now();
  const activeLocks = {};

  Object.entries(rawLocks).forEach(([tabId, lockValue]) => {
    const createdAt = Number(lockValue?.createdAt);
    if (Number.isFinite(createdAt) && now - createdAt < REQUEST_LOCK_TTL_MS) {
      activeLocks[tabId] = lockValue;
    }
  });

  return activeLocks;
}

function storageGet(keys) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(keys, (result) => {
      const runtimeError = chrome.runtime.lastError;
      if (runtimeError) {
        reject(new Error(runtimeError.message));
        return;
      }

      resolve(result);
    });
  });
}

function storageSet(value) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set(value, () => {
      const runtimeError = chrome.runtime.lastError;
      if (runtimeError) {
        reject(new Error(runtimeError.message));
        return;
      }

      resolve();
    });
  });
}

function queryActiveTab() {
  return new Promise((resolve, reject) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const runtimeError = chrome.runtime.lastError;
      if (runtimeError) {
        reject(new Error(runtimeError.message));
        return;
      }

      const activeTab = tabs[0];
      if (!activeTab || typeof activeTab.id !== "number") {
        reject(new Error("No active tab found"));
        return;
      }

      resolve(activeTab);
    });
  });
}

function executeScript(tabId) {
  return new Promise((resolve, reject) => {
    chrome.scripting.executeScript(
      {
        target: { tabId },
        files: ["limits.js", "vendor/Readability.js", "content.js"]
      },
      () => {
        const runtimeError = chrome.runtime.lastError;
        if (runtimeError) {
          reject(new Error(runtimeError.message));
          return;
        }

        resolve();
      }
    );
  });
}

function runtimeSendMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      const runtimeError = chrome.runtime.lastError;
      if (runtimeError) {
        reject(new Error(runtimeError.message));
        return;
      }

      resolve(response);
    });
  });
}

function createTab(url, active) {
  return new Promise((resolve, reject) => {
    chrome.tabs.create({ url, active }, (tab) => {
      const runtimeError = chrome.runtime.lastError;
      if (runtimeError) {
        reject(new Error(runtimeError.message));
        return;
      }

      resolve(tab);
    });
  });
}

function updateTab(tabId, updateProperties) {
  return new Promise((resolve, reject) => {
    chrome.tabs.update(tabId, updateProperties, (tab) => {
      const runtimeError = chrome.runtime.lastError;
      if (runtimeError) {
        reject(new Error(runtimeError.message));
        return;
      }

      resolve(tab);
    });
  });
}
